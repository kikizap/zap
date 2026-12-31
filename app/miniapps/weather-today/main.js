const cities = { 서울: [37.57, 126.98], 부산: [35.18, 129.08], 제주: [33.5, 126.53], Tokyo: [35.68, 139.69], 'New York': [40.71, -74.01], London: [51.51, -0.13] }
const skies = { ko: ['맑아요', '구름이 껴요', '안개가 껴요', '비가 와요', '눈이 와요', '천둥 번개가 쳐요'], en: ['clear', 'cloudy', 'fog', 'rain', 'snow', 'thunderstorms'] }
// World Meteorological Organization weather codes.
const sky = code => (code <= 1 ? 0 : code <= 3 ? 1 : code <= 48 ? 2 : code >= 95 ? 5 : (code >= 71 && code <= 77) || code === 85 || code === 86 ? 4 : 3)

async function run({ inputs, language }) {
  const city = inputs.city ?? '서울', [lat, lon] = cities[city]
  // People there would have to convert anything else.
  const unit = city === 'New York' && language === 'en' ? 'fahrenheit' : 'celsius', mark = unit === 'fahrenheit' ? '°F' : '°C'
  const page = await zap.open(`https://api.open-meteo.com/v1/forecast?temperature_unit=${unit}&latitude=${lat}&longitude=${lon}&current=temperature_2m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`)
  const data = JSON.parse(page.text.slice(page.text.indexOf('{'), page.text.lastIndexOf('}') + 1)), { daily } = data
  const now = Math.round(data.current.temperature_2m), low = Math.round(daily.temperature_2m_min[0]), high = Math.round(daily.temperature_2m_max[0]), rain = daily.precipitation_probability_max[0] ?? 0
  const kind = sky(daily.weather_code[0]), umbrella = kind >= 3 || rain >= 50
  return language === 'ko'
    ? `${city}은 지금 ${now}도, 오늘 ${low}~${high}도예요. ${skies.ko[kind]}.\n비나 눈이 올 확률은 ${rain}%예요. ${umbrella ? '우산을 챙기세요.' : '우산은 없어도 되겠어요.'}`
    : `${city}: ${now}${mark} now, ${low} to ${high}${mark} today, ${skies.en[kind]}.\n${rain}% chance of rain or snow. ${umbrella ? 'Take an umbrella.' : 'You can leave the umbrella.'}`
}
