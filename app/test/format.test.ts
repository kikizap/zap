import { describe, expect, it } from 'vitest'
import { format, isBrief, message, plain, readable } from '../src/core/format'

describe('answers in the speech bubble', () => {
  it('reads lists, titles and bold words', () => {
    expect(format('오늘 소식이에요.\n\n## 뉴스\n- **첫째** 소식\n  - 자세히\n2. 둘째')).toEqual([
      { kind: 'text', spans: [{ text: '오늘 소식이에요.' }] },
      { kind: 'title', gap: true, spans: [{ text: '뉴스' }] },
      { kind: 'item', mark: '•', spans: [{ text: '첫째', bold: true }, { text: ' 소식' }] },
      { kind: 'item', mark: '•', inner: true, spans: [{ text: '자세히' }] },
      { kind: 'item', mark: '2.', spans: [{ text: '둘째' }] },
    ])
  })
  it('always says which site a link goes to', () => {
    expect(format('[naver.com](https://evil.example/a_(b)) 봐요')[0]!.spans).toEqual([{ text: 'naver.com (evil.example)', url: 'https://evil.example/a_(b)' }, { text: ' 봐요' }])
    expect(format('https://www.naver.com/news에서, https://a.com.')[0]!.spans).toEqual([
      { text: 'naver.com', url: 'https://www.naver.com/news' }, { text: '에서, ' }, { text: 'a.com', url: 'https://a.com' }, { text: '.' }])
  })
  it('makes links only of web addresses, and leaves HTML as words', () => {
    for (const words of ['[a](javascript:alert(1))', '[a](file:///etc/hosts)', '<img src=x onerror=1>']) expect(format(words)[0]!.spans).toEqual([{ text: words }])
  })
  it('does not show loose marks while bold words arrive', () => {
    expect(format('가격은 **12,0')[0]!.spans).toEqual([{ text: '가격은 ' }, { text: '12,0', bold: true }])
    expect(format('가격은 **')[0]!.spans).toEqual([{ text: '가격은 ' }])
  })
  it('keeps ordinary words as they are', () => {
    for (const words of ['5 * 3 = 15', 'snake_case_name', '-3도예요', '12.5%']) expect(plain(words)).toBe(words)
  })
  it('turns tables into lines and drops fences', () => {
    expect(plain('| 이름 | 값 |\n|---|---|\n| A | 1 |\n```js\nx\n```')).toBe('• 이름 · 값\n• A · 1\nx')
  })
  it('sends messages without marks, but with empty lines and whole addresses', () => {
    expect(message('**1257회** 결과\n\n- **A** 1, 2\n- [뉴스](https://a.com/b?c=1)\nhttps://www.naver.com/x')).toBe('1257회 결과\n\n• A 1, 2\n• 뉴스 https://a.com/b?c=1\nhttps://www.naver.com/x')
  })
  it('turns raw data into a list, and leaves other words alone', () => {
    expect(readable('[{"name":"ledger","text":"1개월\\n3개월"},{"name":"game","text":null}]')).toBe('- name: ledger · text: 1개월 3개월\n- name: game · text: –')
    expect(readable('{"city":"서울","days":[{"day":"월","low":-3},{"day":"화","low":1}]}')).toBe('- **city** 서울\n- **days**\n  - day: 월 · low: -3\n  - day: 화 · low: 1')
    for (const words of ['[a](https://a.com) 봐요', '{안녕}', '오늘은 3도예요.', '[1/2] 진행']) expect(readable(words)).toBe(words)
  })
  it('shows only short sentences large', () => {
    expect(isBrief(format('서울은 지금 3도예요.'))).toBe(true)
    expect(isBrief(format('- 하나'))).toBe(false)
    expect(isBrief(format('가'.repeat(71)))).toBe(false)
  })
})
