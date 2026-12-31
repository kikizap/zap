async function run({ inputs, language }) {
  const { amount = 1, from = 'USD', to = 'KRW' } = inputs
  if (from === to) throw new Error(language === 'ko' ? '서로 다른 돈을 골라 주세요.' : 'Choose two different currencies.')
  const page = await zap.open(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`)
  const { date, rates } = JSON.parse(page.text.slice(page.text.indexOf('{'), page.text.lastIndexOf('}') + 1))
  const show = (value, currency) => value.toLocaleString(language, { style: 'currency', currency })
  return language === 'ko'
    ? `${show(amount, from)}는 약 ${show(amount * rates[to], to)}이에요.\n${date} 유럽중앙은행 기준 환율이고, 은행에서 바꿀 때는 수수료가 붙어 달라져요.`
    : `${show(amount, from)} is about ${show(amount * rates[to], to)}.\nEuropean Central Bank reference rate of ${date}. Banks add their own fees.`
}
