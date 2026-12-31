import type { Question } from './bridge'
import type { PageElement } from './guard'
import { siteOf } from './sites'

/**
 * What the user asked for is allowed: nobody wants to be asked again about their own words.
 * Only what the user typed counts. What an AI or a website says never does, because a website can talk an AI into things.
 */
export const wishes = ['send', 'remove', 'book', 'join', 'download', 'files', 'history', 'reminders', 'later', 'save'] as const
export type Wish = (typeof wishes)[number]
/** `user`: always the user's own decision. `none`: nothing worth a question. */
export type Act = Wish | 'user' | 'none'

/** Every question, or only those that need the user. */
export const askings = ['needed', 'always'] as const
export type Asking = (typeof askings)[number]

const said: Record<Wish, RegExp> = {
  send: /보내|보낼|전송|발송|부쳐|답장|답글|댓글|올려|올리|게시|등록|제출|남겨|공유|전해|포스팅|(한테|에게|께) .{0,40}(알려|말해|물어)|\b(send|post|publish|submit|reply|comment|share|message|e-?mail|text|tweet|tell (him|her|them|my (?!self)))\b/i,
  remove: /지워|지우|삭제|제거|취소|해지|없애|비워|로그아웃|\b(delete|remove|cancel|clear|erase|unsubscribe|get rid of|(log|sign) ?(me )?out)\b/i,
  book: /예약|신청|응모|투표|접수|등록|예매|\b(book|reserve|apply|vote|register|sign (me )?up|enter)\b/i,
  join: /가입|구독|팔로우|계정.{0,6}만들|\b(sign (me )?up|register|join|subscribe|follow|create an account)\b/i,
  download: /다운|받아|저장|내려 ?받|\b(download|save|get me)\b/i,
  files: /올려|올리|업로드|첨부|보내|제출|\b(upload|attach|send|submit)\b/i,
  history: /어제|그제|그저께|지난|아까|전에|예전|최근|봤|보던|본 |읽|열었|열어 ?본|방문|기록|북마크|즐겨찾기|\b(yesterday|earlier|last|recent(ly)?|before|saw|seen|read|visited|opened|history|bookmarks?)\b/i,
  reminders: /알림|알려|할 ?일|리마인|까먹|잊|챙겨|메모|적어|\b(remind(er|ers)?|to-?dos?|tasks?|forget|note)\b/i,
  later: /마다|매일|매주|매월|매달|매년|평일|주말|요일|내일|모레|이따|나중|다음 ?(주|달)|아침|점심|저녁|밤에|오전|오후|\d ?(시|분|일|시간)|예약|반복|자동|\b(every|each|daily|weekly|monthly|weekdays?|weekends?|tomorrow|tonight|later|schedule|automatically|(at|in|by) \d+|(mon|tues|wednes|thurs|fri|satur|sun)days?|morning|evening|noon|o'clock)\b/i,
  save: /저장|미니 ?앱|만들|또 |다시 (쓸|쓰|하)|기억해|자동화|\b(save|keep|mini-?app|make|build|again|automate|remember)\b/i,
}
/** "Write it but do not send it", or "ask me first". Then nothing goes without a question. */
const careful = /(보내|올리|올려|지우|지워|삭제|취소|예약|신청|등록|제출|전송|게시|가입|저장|받|하)[가-힣]{0,2}지(는|도)? ?(마|말|않)|(말고|말아|말 것|금지)|초안|먼저 (물어|보여|확인)|전에.{0,12}(물어|보여|확인|알려)|(물어|확인|허락|승인|보여|검토) ?(보고|하고|받고|받은|받아|주고|준|한|할) ?(나서|다음|뒤|후|보)?|(보여|확인|검토|허락|승인).{0,8}(다음|뒤|후)에?|\b(don'?t|do not|never|without (sending|posting|deleting|booking)|draft|ask me|check with me|(show|read) (it |that |this )?(to )?me\b.{0,40}\b(first|before|then)|let me (see|check|read|review|approve)|(after|once|until) i\b.{0,20}\b(ok|okay|approve|confirm|agree|check|see|say)|before you)\b/i
const goAhead = /^(응|어|네|넵|예|그래|좋아|ㅇㅇ|ㅇㅋ|ㄱㄱ|오케이|콜|진행|해 ?줘|그렇게|ok(ay)?|yes|yep|yeah|sure|go( ahead)?|do it|please)([ ,.!~]|해|하|$)/i
/** Something for the user's own phone is no message to anybody. */
const toMyself = /((내|제|나의) ?)?(아이폰|핸드폰|휴대폰|폰)(으로|에|에다)? ?(좀 )?(보내|쏴|전송|알려)[가-힣]*|(나|저)(한테|에게) ?(보내|알려|전송)[가-힣]*|(내게|제게) ?(보내|알려)[가-힣]*|\b(send|text|message|e-?mail|tell|share)( [\w' ]{1,60}?)? (to )?(me|my (i?phone|mobile|cell))\b/gi

export interface Said { wishes: ReadonlySet<Wish>; words: string; /** Websites they named. What they asked for is meant for these. */ sites?: string[] }

const named = /(?:https?:\/\/|\b)((?:[\w-]+\.)+(?:com|net|org|kr|co|io|dev|ai|app|me|tv|jp|uk|de|fr|eu|us|shop|store|site|example)(?::\d+)?|(?<=https?:\/\/)[\w.-]+(?::\d+)?)/gi

/** `before` is what the user said just before, which a short "yes, do it" is about. */
export function hear(message: string, before = ''): Said {
  const now = message.trim(), words = now.length <= 16 && goAhead.test(now) ? `${before}\n${now}` : now
  if (careful.test(words)) return { wishes: new Set(), words }
  const others = words.replace(toMyself, ' ')
  const heard = new Set(wishes.filter(wish => said[wish].test(wish === 'send' ? others : words)))
  // Something for later may need a mini-app first.
  if (heard.has('later')) heard.add('save')
  return { wishes: heard, words, sites: [...words.matchAll(named)].map(([, host]) => siteOf(`https://${host!}`)).filter(Boolean) }
}

/** A mini-app that the user started by hand, with everything they filled in. */
export const byHand = (inputs: object): Said => ({ wishes: new Set(wishes), words: Object.values(inputs).join('\n') })

const money = /\b(buy|purchase|orders?|pay(ment)?|check ?out|subscribe|donate|bid|transfer|upgrade|start (free )?trial)\b|구매|구입|결제|주문|송금|이체|충전|입금|출금|후원|입찰|(유료|정기) ?구독|구독(하기|신청)?$|[₩$€£¥] ?\d|\d ?(원|달러|usd|krw)\b|\d원/i
/** Looks at something about money, and spends none. */
const looksOnly = /^(내|나의|전체|최근|지난)? ?(주문|구매|결제|예약|신청|입금|출금|이체|구독)[ /]?(내역|목록|조회|현황|기록|상태)( ?(보기|조회|확인))?$|^(view|see|track|show|my|your|all|recent)?( my| your| all)? ?(orders?|payments?|purchases?|bookings?|reservations?|subscriptions?)( (history|status|details|list))?$|^(sort|order) by\b|^sort order$/i
/** Cannot be undone, or lets somebody into the user's account. */
const grave = /탈퇴|계정.{0,4}(삭제|해지|폐쇄)|영구|완전히 삭제|휴지통 비우기|\b(delete|close|deactivate|terminate|remove) (my |your |this |the )?account\b|\b(permanently|forever|empty (the )?(trash|bin))\b/i
const grants = /\b(authori[sz]e|grant|allow access|give access|approve)\b|권한|승인|액세스 허용|접근 허용/i
const cookies = /cookie|쿠키/i
const kinds: [RegExp, Act][] = [
  [/\b(delete|remove|cancel \w+|unsubscribe|discard|(log|sign) ?out)\b|삭제|제거|\S ?취소|취소하기|해지|지우기|지웁|비우기|로그아웃/i, 'remove'],
  [/\b(book|reserve|apply (now|for|to)|easy apply|vote)\b|예약|신청|응모|투표|예매|접수/i, 'book'],
  [/\b(sign ?up|register|join|create (an |my )?account)\b|가입|회원 ?등록/i, 'join'],
  [/\b(send|submit|post|publish|share|reply|comment|tweet)\b|전송|보내기|보냅|보냄|발송|제출|등록|게시|올리기|작성|답글|댓글|답장|공유/i, 'send'],
]
/** The page is about paying, so even a plain "Continue" can be the last step. */
const till = /결제 ?(금액|수단|정보|방법|하시겠)|총 ?(결제|주문|상품) ?금액|최종 ?결제|카드 ?(번호|정보)|\b(order total|amount due|total due|payment (method|details|information)|card number|billing address|place your order)\b/i
const onward = /^(확인|예|네|다음|계속( ?하기)?|완료|동의.*|진행( ?하기)?|ok|okay|yes|confirm|continue|next|done|finish|proceed|submit|agree.*|accept.*)?$/i

/** The amount a page asks for, so that the user can see what they agree to. */
export const priceOn = (page: string) => /(?:(?:총|최종) ?)?(?:결제|주문|상품) ?(?:예정 ?)?금액[^\d\n]{0,12}\d[\d,]* ?원|\b(?:order total|total due|amount due|total)\b[^\d\n]{0,12}\d[\d,.]*(?: ?(?:usd|eur|krw))?/i.exec(page)?.[0].replace(/\s+/g, ' ').trim()

/** What pressing this would do, by the words on it. `page` is the text around it. */
export function actOf({ name, kind, submits, type }: Pick<PageElement, 'name' | 'kind' | 'submits' | 'type'>, page = '', typing = false): Act {
  const label = name.trim()
  if (typing) {
    if (till.test(page)) return 'user'
    // One line in a form is a value. Several lines, or a field for a message, go to somebody.
    return !type || kind !== 'field' || /message|comment|reply|chat|메시지|댓글|답글|답장|채팅|대화|내용/i.test(label) ? 'send' : 'none'
  }
  if (looksOnly.test(label)) return 'none'
  if (grave.test(label) || money.test(label)) return 'user'
  if (cookies.test(label) || (cookies.test(page) && /^(모두|전체|필수)? ?(동의|수락|허용|거부|accept|allow|agree|reject|decline)( all| 모두)?( cookies)?$/i.test(label))) return 'none'
  if (grants.test(label)) return 'user'
  if (onward.test(label) && till.test(page)) return 'user'
  const found = kinds.find(([words]) => words.test(label))?.[1]
  if (found) return found
  if (/\b(agree|accept)\b|동의|수락/i.test(label)) return 'join'
  // Nobody can tell what a form without words on its button does.
  return !label && submits ? 'send' : 'none'
}

/** The same for an action described in words, such as a step in an app on the computer. Unclear ones stay with the user. */
export function actIn(action: string): Act {
  if (grave.test(action) || money.test(action) || grants.test(action)) return 'user'
  return kinds.find(([words]) => words.test(action))?.[1] ?? (said.send.test(action) ? 'send' : said.remove.test(action) ? 'remove' : 'user')
}

/** Whether the user's own words already answer the question. */
export function settles(heard: Said | undefined, { act = 'user', to, doing, host = '', site = host }: Pick<Question, 'act' | 'to'> & Partial<Question>): boolean {
  if (act === 'none') return true
  if (act === 'user' || !heard?.wishes.has(act)) return false
  // On another website than the one the user named, a page may have talked the AI into it.
  if (heard.sites?.length && doing && ['clicking', 'sending', 'sharing'].includes(doing) && /[.:]/.test(site)) {
    const here = siteOf(`https://${site}`)
    if (!heard.sites.some(named => here === named || here.endsWith(`.${named}`))) return false
  }
  // A message goes only to somebody the user named.
  const words = heard.words.replace(/\s/g, '')
  return (to ?? []).every(name => words.includes(name.replace(/\s/g, '')))
}
