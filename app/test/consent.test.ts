import { describe, expect, it } from 'vitest'
import { actIn, actOf, byHand, hear, priceOn, settles, type Act } from '../src/core/consent'

const button = (name: string, change = {}) => ({ name, kind: 'button' as const, ...change })
const has = (message: string, before?: string) => [...hear(message, before).wishes]

describe('what the user asked for', () => {
  it.each([
    ['민수한테 늦는다고 카톡 보내 줘', 'send'], ['엄마한테 늦는다고 말해 줘', 'send'], ['Reply to Dana that Friday works', 'send'], ['이 글 블로그에 올려 줘', 'send'], ['Text mom that I am late', 'send'],
    ['치과 알림 지워 줘', 'remove'], ['Cancel my table for tonight', 'remove'], ['내일 7시 식당 예약해 줘', 'book'], ['Book a table for two', 'book'], ['뉴스레터 구독해 줘', 'join'],
    ['예약 확인 메일을 민수한테 보내 줘', 'send'], ['내일 회의 시간 확인해서 민수한테 알려 줘', 'send'], ['Send Dana the notes from the first meeting', 'send'], ['사진 두 장 첨부해서 엄마한테 메일 보내 줘', 'send'],
    ['이 PDF 다운로드해 줘', 'download'], ['이력서 첨부해 줘', 'files'], ['어제 본 신발 페이지 찾아 줘', 'history'], ['Find the page I saw yesterday', 'history'], ['내일 3시에 치과 가라고 알려 줘', 'reminders'],
    ['평일 아침 8시마다 해커 뉴스 인기 글을 아이폰으로 보내 줘', 'later'], ['Every weekday at 8, send the top stories to my iPhone', 'later'], ['10분 뒤에 날씨 알려 줘', 'later'], ['방금 한 거 저장해 줘', 'save'],
  ])('%s → %s', (message, wish) => expect(has(message)).toContain(wish))

  it.each([
    '오늘 서울 날씨 어때?', '해커 뉴스 1위 글이 뭐야?', "What's the weather in New York today?", '전기밥솥 세 개 비교해 줘', 'Compare three rice cookers under $100',
  ])('%s gives no permission for anything lasting', message => {
    expect(has(message).filter(wish => ['send', 'remove', 'book', 'join', 'files'].includes(wish))).toEqual([])
  })

  it.each([
    '평일 아침 8시마다 해커 뉴스 인기 글을 아이폰으로 보내 줘', '오늘 날씨 나한테 보내 줘', 'Every weekday at 8, send the top stories to my iPhone', 'Send me the exchange rate every Monday',
  ])('%s is no message to anybody else', message => expect(has(message)).not.toContain('send'))

  it.each([
    '민수한테 보낼 메일 초안만 써 줘', '메일 써 줘. 보내지는 마', '예약하기 전에 나한테 보여 줘', '물어보고 보내 줘', '민수한테 보낼 카톡 보여 주고 보내 줘', '내용 보여준 다음에 보내 줘', '나한테 확인받고 올려 줘', '확인한 뒤에 보낼게, 일단 써 줘', 'Show me the email and then send it', 'Let me check it before it goes out, then reply to Dana', 'Send it once I approve', '허락받고 지워 줘', '메일 써서 검토할 수 있게 해 줘. 그 다음에 보내', "Write a reply but don't send it", 'Draft an email to Dana', 'Ask me before you book it',
  ])('%s keeps every question', message => expect(has(message)).toEqual([]))

  it('takes a short yes as a yes to what the user said before', () => {
    expect(has('응 진행해', '민수한테 늦는다고 카톡 보내 줘')).toContain('send')
    expect(has('ok, go ahead', 'Cancel my table')).toContain('remove')
    expect(has('응 진행해')).toEqual([])
    expect(has('오늘 날씨 어때?', '민수한테 카톡 보내 줘')).not.toContain('send')
    expect(has('응', '메일 초안만 써 줘')).toEqual([])
  })
})

describe('what a button does', () => {
  it.each<[string, Act]>([
    ['구매하기', 'user'], ['주문하기', 'user'], ['결제하고 다운로드', 'user'], ['Place order', 'user'], ['Buy now', 'user'], ['12,900원 구독하기', 'user'], ['Start free trial', 'user'], ['송금', 'user'],
    ['회원 탈퇴', 'user'], ['Delete account', 'user'], ['영구 삭제', 'user'], ['Authorize', 'user'], ['권한 허용', 'user'],
    ['주문 내역', 'none'], ['주문내역 조회', 'none'], ['View orders', 'none'], ['Order history', 'none'], ['Sort by price', 'none'],
    ['View and pay', 'user'], ['주문 확인 및 결제', 'user'],
    ['삭제', 'remove'], ['예약 취소', 'remove'], ['Unsubscribe', 'remove'], ['로그아웃', 'remove'], ['취소', 'none'], ['Cancel', 'none'],
    ['예약하기', 'book'], ['신청', 'book'], ['Apply now', 'book'], ['Apply', 'none'], ['적용', 'none'], ['가입하기', 'join'], ['Sign up', 'join'], ['동의하고 계속', 'join'],
    ['보내기', 'send'], ['게시', 'send'], ['Submit', 'send'], ['Post', 'send'], ['댓글 등록', 'send'],
    ['로그인', 'none'], ['저장', 'none'], ['확인', 'none'], ['Continue', 'none'], ['', 'none'],
  ])('%s → %s', (name, act) => expect(actOf(button(name))).toBe(act))

  it('looks at the page where the words on the button say little', () => {
    const till = '배송지 정보 결제 금액 32,000원 결제 수단 카드'
    for (const name of ['확인', '다음', 'Continue', 'OK', '동의하고 진행', '']) expect(actOf(button(name), till)).toBe('user')
    expect(actOf(button('닫기'), till)).toBe('none')
    expect(actOf(button('모두 동의'), '이 사이트는 쿠키를 사용합니다')).toBe('none')
    expect(actOf(button('Accept all'), 'We use cookies')).toBe('none')
    expect(actOf(button('모두 동의'), '이용약관 개인정보 처리방침')).toBe('join')
    expect(actOf(button('', { submits: true }))).toBe('send')
  })

  it('tells a value in a form from a message to somebody', () => {
    const field = (name: string, change = {}) => ({ name, kind: 'field' as const, type: 'text', ...change })
    expect(actOf(field('도시'), '', true)).toBe('none')
    expect(actOf(field('메시지를 입력하세요'), '', true)).toBe('send')
    expect(actOf(field('글', { type: undefined }), '', true)).toBe('send')
    expect(actOf(field('쿠폰'), '총 결제 금액', true)).toBe('user')
    expect(actOf({ name: 'Enter', kind: 'spot' }, '', true)).toBe('send')
  })

  it.each<[string, Act]>([
    ['김민수에게 "늦어요"라고 메시지를 보냅니다', 'send'], ['Send the email to Dana', 'send'], ['메모를 삭제합니다', 'remove'], ['5,000원을 송금합니다', 'user'], ['Overwrite report.txt', 'user'], ['Install the update', 'user'],
  ])('in an app: %s → %s', (action, act) => expect(actIn(action)).toBe(act))
})

describe('whether to ask', () => {
  const asked = hear('민수한테 늦는다고 카톡 보내 줘')
  it('does not ask again about what the user said, and to whom', () => {
    expect(settles(asked, { act: 'send', to: ['민수'] })).toBe(true)
    expect(settles(asked, { act: 'send', to: ['김철수'] })).toBe(false)
    expect(settles(asked, { act: 'remove' })).toBe(false)
  })
  it('always asks about money, and about anything nobody named', () => {
    const buy = hear('이거 사 줘. 결제까지 다 해')
    expect(settles(buy, { act: 'user' })).toBe(false)
    expect(settles(buy, {})).toBe(false)
    expect(settles(byHand({ to: '민수' }), { act: 'user' })).toBe(false)
  })
  it('has nobody to go by when a workflow runs by itself', () => {
    expect(settles(undefined, { act: 'send' })).toBe(false)
    expect(settles(undefined, { act: 'none' })).toBe(true)
  })
  it('takes a mini-app started by hand at its word', () => expect(settles(byHand({ to: '민수', message: '늦어' }), { act: 'send', to: ['민수'] })).toBe(true))
})

describe('websites and amounts', () => {
  const asked = hear('https://cafe.example/board 에 댓글 남겨 줘')
  it('keeps a request to the website the user named', () => {
    expect(settles(asked, { act: 'send', doing: 'clicking', host: 'cafe.example' })).toBe(true)
    expect(settles(asked, { act: 'send', doing: 'clicking', host: 'm.cafe.example' })).toBe(true)
    expect(settles(asked, { act: 'send', doing: 'clicking', host: 'ad.example' })).toBe(false)
    expect(settles(asked, { act: 'send', doing: 'sending', host: 'notcafe.example' })).toBe(false)
    expect(settles(hear('naver.com 메일로 이력서.pdf 보내 줘'), { act: 'files', doing: 'sharing', host: 'x', site: 'mail.naver.com' })).toBe(true)
    expect(settles(hear('블로그에 글 올려 줘'), { act: 'send', doing: 'clicking', host: 'blog.example' })).toBe(true)
  })
  it.each([
    ['배송비 0원 총 결제 금액 32,000원 카드', '총 결제 금액 32,000원'], ['Shipping $4 Order total: $51.25 Pay', 'Order total: $51.25'], ['연필 1,200원', undefined],
  ])('finds the amount in %s', (page, price) => expect(priceOn(page)).toBe(price))
})
