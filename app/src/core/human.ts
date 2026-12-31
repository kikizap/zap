/**
 * Recognises "are you human?" checks, so that Zap can hand them to the user at the right moment.
 * Zap never solves them, never presses them, and never pretends to be a person.
 */
export type Check =
  /** In the way right now. */
  | 'now'
  /** Part of a form: it matters once the form is sent. */
  | 'form'

/** Where a check leaves its answer once the user has passed it. */
export const answerFields = { recaptcha: 'g-recaptcha-response', hcaptcha: 'h-captcha-response', turnstile: 'cf-turnstile-response' } as const
export type Maker = keyof typeof answerFields

/** `box` is the small "I'm not a robot" box, and `task` a puzzle that is open. */
export function checkFrame(address: string): { maker?: Maker; kind: 'box' | 'task' } | undefined {
  let url: URL
  try { url = new URL(address) } catch { return }
  const { hostname: host, pathname: path } = url
  const on = (site: string) => host === site || host.endsWith(`.${site}`)
  const says = `${url.search}&${url.hash.slice(1)}`
  if ((on('google.com') || on('recaptcha.net')) && path.startsWith('/recaptcha/')) {
    if (path.endsWith('/bframe')) return { maker: 'recaptcha', kind: 'task' }
    return path.endsWith('/anchor') && !/[?&]size=invisible/.test(says) ? { maker: 'recaptcha', kind: 'box' } : undefined
  }
  if (on('hcaptcha.com')) {
    if (/[?&]frame=challenge/.test(says)) return { maker: 'hcaptcha', kind: 'task' }
    return /[?&]frame=checkbox(&|$)/.test(says) && !/[?&]size=invisible/.test(says) ? { maker: 'hcaptcha', kind: 'box' } : undefined
  }
  if (host === 'challenges.cloudflare.com') return { maker: 'turnstile', kind: 'box' }
  // These only show up when there is something to do.
  if (on('arkoselabs.com') || on('funcaptcha.com') || on('captcha-delivery.com') || on('geetest.com')) return { kind: 'task' }
}

const words = new RegExp([
  String.raw`unusual traffic|verify (that )?you(['’]?re| are) (a |not a )?(human|robot|bot)|are you (a )?(human|robot)|i['’]?.?m not a robot|press (and|&) hold`,
  String.raw`confirm (that )?you(['’]?re| are) (a )?human|performing security verification|needs to review the security of your connection`,
  // The word alone is also in the titles of ordinary pages, such as the one that says you got through.
  String.raw`(complete|solve|enter|pass|type|fill in|finish)[^.\n]{0,30}captcha|captcha (is )?(challenge|required|verification|check|below)`,
  '캡[차챠][^.\\n]{0,10}(입력|인증해|확인해|풀어|완료해)|(re|h)?captcha[^.\\n]{0,10}(입력|인증해|확인해|풀어|완료해)',
  '자동 ?입력 ?방지|비정상적인 트래픽|로봇이 아닙니다|사람인지 확인|사람임을 확인|보안 ?문자를? ?입력|길게 누르',
].join('|'), 'i')
/** Pages that look at the browser for a moment and usually let it through by themselves. */
const passing = /just a moment|checking your browser|checking if the site connection is secure|잠시만 기다리십시오|브라우저를 확인하는 중/i
const refusal = new RegExp(`access denied|비정상적인 접근|${words.source}|${passing.source}`, 'i')

/** A notice about a check that runs unseen. There is nothing for anyone to do. */
const notice = /(this site is )?protected by (re|h)?captcha[^.\n]*|(re|h)?captcha ?(으?로|에 의해|의) ?보호[^.\n]*/gi

/** The page after a check, which may still talk about it. */
const through = /인증(이|에)? ?(성공|완료)|확인(이)? ?완료|verification (was )?(successful|complete)|you(['’]?re| are| have been) verified|success[^.\n]{0,20}verified/i

interface Page { title: string; text: string; elements: { kind: string }[] }
const brief = (page: Page, pattern: RegExp) => page.text.length < 1500 && pattern.test(`${page.title} ${page.text}`.replace(notice, ''))
/** Words alone only count on a short page. An article about CAPTCHAs is not one. */
export const saysCheck = (page: Page) => brief(page, words) && !brief(page, through)
export const saysPassing = (page: Page) => brief(page, passing)
export const saysRefused = (page: Page) => brief(page, refusal)

/** A box on a page with nothing else to fill in is what stands in the way. */
export function urgency(page: Page, found: Check | 'passed' | undefined): Check | undefined {
  // The words stay on the page after the user has done it.
  if (found === 'passed') return
  if (found === 'now' || saysPassing(page)) return 'now'
  const fields = page.elements.some(({ kind }) => kind === 'field' || kind === 'select')
  if (found === 'form') return page.text.length < 1500 && !fields ? 'now' : 'form'
  return saysCheck(page) ? 'now' : undefined
}
