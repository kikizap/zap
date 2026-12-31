import { siteOf, type Rule } from './sites'

/** What a page says about something Zap could use. All of it is written by the page. */
export interface PageElement {
  ref: number
  /** A `spot` is something without a clear role, such as a picture, a map or a plain element used as a button. */
  kind: 'link' | 'button' | 'field' | 'choice' | 'select' | 'file' | 'spot'
  name: string
  /** The input type or link address, when there is one. */
  type?: string
  href?: string
  autocomplete?: string
  /** Submits a form when clicked. */
  submits?: boolean
  /** Belongs to a search box or search form. */
  search?: boolean
  /** An "are you human?" check. Only the user may touch it. */
  human?: boolean
  /** Part of a site that Zap may not see, embedded in this page. */
  hidden?: boolean
}

export type Verdict = 'allow' | 'ask' | 'refuse'

const secret = /password|passcode|passwd|\bpin\b|cvc|cvv|card ?number|security code|비밀번호|암호|카드 ?번호|주민(등록)? ?번호|계좌 ?번호|인증 ?번호|보안 ?코드/i
const lasting = new RegExp([
  String.raw`\b(buy|purchase|order|pay|checkout|check out|subscribe|unsubscribe|donate|bid|book|reserve|transfer)\b`,
  String.raw`\b(send|submit|post|publish|share|reply|save|apply|delete|remove|cancel|confirm|agree|accept|allow|approve|yes|ok)\b`,
  String.raw`\b(sign ?(in|up|out)|log ?(in|out)|register|join|install)\b`,
  '구매|구입|결제|주문|송금|이체|충전|입금|출금|신청|예약|응모|투표|전송|보내기|발송|제출|등록|게시|올리기|작성|답글|공유|저장|적용',
  '삭제|제거|취소|해지|탈퇴|확인|동의|수락|허용|승인|로그인|로그아웃|가입|설치|좋아요|팔로우|구독',
].join('|'), 'i')
const lastingLink = /\b(log ?out|sign ?out|delete|remove|unsubscribe|confirm)\b|로그아웃|삭제|해지|탈퇴|구독 취소/i

/** Buttons that only bring up the file window. Zap asks there, where the user also picks the file, so one question is enough. */
const picksFile = new RegExp([
  String.raw`^(upload|attach|choose|select|add|browse)( an?| your| the| some)? ?(files?|photos?|images?|pictures?|documents?|videos?|attachments?)?$`,
  '^(파일|사진|이미지|그림|문서|영상|동영상|첨부 ?파일)(을|를)? ?(올리기|업로드|첨부|첨부하기|선택|선택하기|고르기|추가|추가하기|찾기|찾아보기)$',
].join('|'), 'i')

/** Money, messages and deletions differ every time, so an earlier "always" must never cover them. */
const everyTime = new RegExp([
  String.raw`\b(buy|purchase|order|pay|checkout|check out|subscribe|unsubscribe|donate|bid|book|reserve|transfer|send|submit|post|publish|reply|delete|remove|cancel)\b`,
  '구매|구입|결제|주문|송금|이체|충전|입금|출금|신청|예약|응모|투표|전송|보내기|발송|제출|등록|게시|올리기|작성|답글|삭제|제거|취소|해지|탈퇴',
].join('|'), 'i')

/** Buttons that spend, send or delete. */
export const isLasting = (name: string) => everyTime.test(name)

/** What an "always" for this click would cover: the same button on the same page. Nothing if it has to be asked every time. */
export function clickMemory(element: PageElement, address: string): string | undefined {
  const name = element.name.trim()
  if (!name || element.submits || everyTime.test(name)) return
  try {
    const { host, pathname } = new URL(address)
    return `click ${host}${pathname} ${element.kind} ${name}`
  } catch { return undefined }
}

/**
 * Following a link only loads a page. Anything that could leave a lasting effect needs the user.
 * Saving and uploading files are not judged by the button: Zap asks when a page really does either.
 */
export function judgeClick(element: PageElement): Verdict {
  if (element.human || element.hidden) return 'refuse'
  if (element.kind === 'file') return 'allow'
  if (element.kind === 'link' && /^https?:/i.test(element.href ?? '')) return lastingLink.test(element.name) ? 'ask' : 'allow'
  if (element.search) return 'allow'
  if (element.kind === 'field' || element.kind === 'select') return 'allow'
  if (!element.submits && picksFile.test(element.name.trim())) return 'allow'
  // A nameless button gives the user and Zap nothing to go on.
  if (element.submits || (element.kind === 'button' && !element.name.trim()) || lasting.test(element.name)) return 'ask'
  return 'allow'
}

/** Passwords and payment details are only ever typed by the user, straight into the browser. */
export function judgeType(element: PageElement, enter: boolean): Verdict {
  if (element.hidden || element.kind !== 'field' || element.type === 'password') return 'refuse'
  if (/^cc-|password|one-time-code/.test(element.autocomplete ?? '') || secret.test(element.name)) return 'refuse'
  return enter && !element.search ? 'ask' : 'allow'
}

/** Enter and Space press whatever has the focus. Other keys only move around or edit. */
export function judgeKey(key: string, focused?: PageElement): Verdict {
  if (focused?.human || focused?.hidden) return 'refuse'
  if (key !== 'Enter' && key !== 'Space') return 'allow'
  if (!focused || focused.kind === 'spot') return key === 'Space' ? 'allow' : 'ask'
  if (focused.kind === 'field') return key === 'Space' ? 'allow' : judgeType(focused, true)
  return judgeClick(focused)
}

/**
 * Sites that do not allow outside AI agents, even on the user's own account. The user can still use them by hand.
 * Coupang: since December 4, 2026, without written approval, for browsing, collecting product details and ordering.
 */
const handsOff = ['coupang.com', 'coupangeats.com']

/** Pages that show secrets such as API keys. Their contents must never reach an AI. */
const secretPages = ['platform.openai.com', 'platform.claude.com', 'console.anthropic.com']

export function whyNoAgents(address: string): 'forbidden' | 'secret' | undefined {
  try {
    const host = new URL(address).hostname
    const on = (sites: string[]) => sites.some(site => host === site || host.endsWith(`.${site}`))
    return on(handsOff) ? 'forbidden' : on(secretPages) ? 'secret' : undefined
  } catch { return undefined }
}

/**
 * Whether an embedded part of a page has to stay hidden from an AI. `addresses` is everything known about where it comes from.
 * Where the user wants to be asked, it is hidden without a question: adverts and maps would ask all day.
 */
export function hiddenInside(addresses: string[], page: string, rule: (site: string) => Rule): boolean {
  return addresses.some(address => {
    if (whyNoAgents(address)) return true
    const site = siteOf(address)
    // The page itself has already been allowed or asked about.
    return !!site && site !== siteOf(page) && rule(site) !== 'allow'
  })
}

/** Keeps Zap on the public web, away from files, this computer and the home network. */
export function isPublicUrl(address: string, extraHost?: string): boolean {
  let url: URL
  try { url = new URL(address) } catch { return false }
  if (extraHost && url.host === extraHost) return true
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return false
  const host = url.hostname.replace(/\.$/, '')
  if (host.startsWith('[')) return false
  if (!host.includes('.') || /\.(local|localhost|internal|lan|home|arpa)$/.test(host)) return false
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return true
  const [a = 0, b = 0] = host.split('.').map(Number)
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168))
}
