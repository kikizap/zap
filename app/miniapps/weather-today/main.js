const skies = { ko: ['맑아요', '구름이 껴요', '안개가 껴요', '비가 와요', '눈이 와요', '천둥 번개가 쳐요'], en: ['clear', 'cloudy', 'fog', 'rain', 'snow', 'thunderstorms'] }
// World Meteorological Organization weather codes.
const sky = code => (code <= 1 ? 0 : code <= 3 ? 1 : code <= 48 ? 2 : code >= 95 ? 5 : (code >= 71 && code <= 77) || code === 85 || code === 86 ? 4 : 3)
// The search below hardly knows cities in Korea by their Korean names, and takes some for a village elsewhere.
const known = {
  서울: [37.57, 126.98], 부산: [35.18, 129.08], 대구: [35.87, 128.6], 인천: [37.46, 126.71], 광주: [35.16, 126.85], 대전: [36.35, 127.38], 울산: [35.54, 129.31], 세종: [36.48, 127.29],
  수원: [37.26, 127.03], 성남: [37.42, 127.13], 고양: [37.66, 126.83], 용인: [37.24, 127.18], 춘천: [37.88, 127.73], 강릉: [37.75, 128.88], 원주: [37.34, 127.92], 속초: [38.21, 128.59],
  청주: [36.64, 127.49], 천안: [36.81, 127.11], 전주: [35.82, 127.15], 군산: [35.97, 126.74], 목포: [34.81, 126.39], 여수: [34.76, 127.66], 순천: [34.95, 127.49],
  포항: [36.02, 129.34], 경주: [35.86, 129.22], 안동: [36.57, 128.73], 창원: [35.23, 128.68], 진주: [35.18, 128.11], 제주: [33.5, 126.53], 서귀포: [33.25, 126.56],
  seoul: [37.57, 126.98], busan: [35.18, 129.08], tokyo: [35.68, 139.69], london: [51.51, -0.13], 'new york': [40.71, -74.01, true], 뉴욕: [40.71, -74.01, true],
}

async function read(address) {
  const { text } = await zap.open(address)
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
}

async function find(city, language) {
  const [lat, lon, american] = known[city.toLowerCase().replace(/(특별|광역|특별자치)?시$/, '')] ?? []
  if (lat) return { lat, lon, american }
  const { results = [] } = await read(`https://geocoding-api.open-meteo.com/v1/search?count=5&language=${language}&name=${encodeURIComponent(city)}`)
  // A small place with the same name would give a wrong answer that looks right.
  const place = results.find(({ population }) => population >= 20000)
  return place && { lat: place.latitude, lon: place.longitude, american: place.country_code === 'US' }
}

async function run({ inputs, language }) {
  const city = (inputs.city ?? '').trim() || (language === 'ko' ? '서울' : 'Seoul'), at = Math.min(Math.max(Math.round(inputs.ahead ?? 0), 0), 14), place = await find(city, language)
  if (!place) return language === 'ko' ? `‘${city}’의 위치를 확실히 알 수 없어요.` : `I am not sure where ${city} is.`
  // People there would have to convert anything else.
  const unit = place.american && language === 'en' ? 'fahrenheit' : 'celsius', mark = unit === 'fahrenheit' ? '°F' : '°C'
  const { current, daily } = await read(`https://api.open-meteo.com/v1/forecast?temperature_unit=${unit}&latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=${at + 1}`)
  const now = Math.round(current.temperature_2m), low = Math.round(daily.temperature_2m_min[at]), high = Math.round(daily.temperature_2m_max[at]), rain = daily.precipitation_probability_max[at] ?? 0
  const day = at > 1 && new Date(`${daily.time[at]}T12:00`).toLocaleDateString(language, { month: 'long', day: 'numeric', weekday: 'short' })
  const kind = sky(daily.weather_code[at]), umbrella = kind >= 3 || rain >= 50
  return language === 'ko'
    ? `${city}: ${day ? `${day}은` : at ? '내일은' : `지금 ${now}도, 오늘은`} ${low}~${high}도예요. ${skies.ko[kind]}.\n비나 눈이 올 확률은 ${rain}%예요. ${umbrella ? '우산을 챙기세요.' : '우산은 없어도 되겠어요.'}`
    : `${city}: ${at ? '' : `${now}${mark} now, `}${low} to ${high}${mark} ${day ? `on ${day}` : at ? 'tomorrow' : 'today'}, ${skies.en[kind]}.\n${rain}% chance of rain or snow. ${umbrella ? 'Take an umbrella.' : 'You can leave the umbrella.'}`
}
