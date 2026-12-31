// Shared 24px outline symbols. The mini-app illustrations below use a 48px grid.
const paths = {
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  tune: 'M4 7h9m5 0h2M4 17h2m5 0h9M15.500 4.500v5M8.500 14.500v5',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  down: 'm6 9 6 6 6-6',
  up: 'm6 15 6-6 6 6',
  back: 'M20 12H4m7-7-7 7 7 7',
  arrow: 'M3 12h18m-6-6 6 6-6 6',
  chevron: 'm9 6 6 6-6 6',
  check: 'm4.5 12 5 5 10-10',
  retry: 'M3.5 10a8.6 8.6 0 1 1 1.7 7M3.5 4v6H9',
  spin: 'M12 3a9 9 0 1 1-8.65 6.5',
  history: 'M3 11a9 9 0 1 1 2 6.7M3 5v6h5m4-4v5l3 2',
  clock: 'M21 12A9 9 0 1 1 3 12a9 9 0 1 1 18 0ZM12 7v5l3 2',
  pause: 'M9 6v12m6-12v12',
  calendar: 'M6 5h12q2 0 2 2v11q0 2-2 2H6q-2 0-2-2V7q0-2 2-2ZM8 3v4m8-4v4M4 10h16m-12 4h1m3 0h1',
  warning: 'M12 7.5v5.2m0 3.6h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  ok: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-13 0 2.7 2.7L16 9.4',
  search: 'M17.2 10.4a6.8 6.8 0 1 1-13.6 0 6.8 6.8 0 0 1 13.6 0Zm-2 4.8 5.4 5.4',
  chat: 'M9 18.7 4 21l1.3-5A8 8 0 0 1 3 10.5C3 5.9 7.2 3 12 3s9 2.9 9 7.5-3.8 8.5-9 8.5q-1.6 0-3-.3ZM8 11h.2m3.7 0h.2m3.7 0h.2',
  globe: 'M21.3 12a9.3 9.3 0 1 1-18.6 0 9.3 9.3 0 0 1 18.6 0ZM3 12h18M12 2.7c5.1 4 5.1 14.6 0 18.6-5.1-4-5.1-14.6 0-18.6Z',
  play: 'M7 5.7a.9.9 0 0 1 1.4-.78l10.3 6.3a.9.9 0 0 1 0 1.56l-10.3 6.3A.9.9 0 0 1 7 18.3Z',
  flow: 'M4 3h5v5H4zM15 16h5v5h-5zM6.5 8v7a3.5 3.5 0 0 0 3.5 3.5h5M12 5.5h2a3.5 3.5 0 0 1 3.5 3.5v3',
  edit: 'm15 5 1.5-1.5a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L19 9 9 19l-5.5 1.5L5 15ZM15 5l4 4',
  trash: 'M3.5 6h17M9 6V3h6v3M6 6l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13m-8 4 .3 7m3.7-7-.3 7',
  more: 'M5 12h.15m6.8 0h.15m6.8 0h.15',
  bolt: 'M10 3h8l-4.5 7H19L7 22l3-9H5Z',
  skip: 'M6 5l9 7-9 7Zm13 0v14',
  send: 'M12 20V4m-7 7 7-7 7 7',
  stop: 'M6 6h12v12H6z',
  widen: 'M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7',
  narrow: 'M20 10h-6V4M4 14h6v6M14 10l6-6M10 14l-6 6',
  restore: 'M9 5 3 11l6 6m-6-6h10q7 0 7 7',
  moreTime: 'M12 7v5l3 2M21 12A9 9 0 1 1 12 3m4.5 1.5h5m-2.5-2.5v5'
};

export type IconName = keyof typeof paths
export const icon = (key: IconName, size = 18) =>
  `<svg class="icon i-${key}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${key === 'more' ? 3.7 : 1.9}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`

const pictures = {
  lotto: `<g transform="rotate(-12 24 24)">
    <path fill="#fff" d="M7 13q0-2 2-2h30q2 0 2 2v7a4 4 0 0 0 0 8v7q0 2-2 2H9q-2 0-2-2v-7a4 4 0 0 0 0-8Z"/>
    <path d="M31 12v3m0 5v2m0 5v2m0 5v2" stroke-dasharray="3 2"/>
    <path fill="#ff6d92" d="m20 16 2.5 5 5.5.8-4 4 1 5.6-5-2.7-5 2.7 1-5.6-4-4 5.5-.8Z"/>
  </g>`,
  news: `<path fill="#6693ff" d="M10 21h31v12a5 5 0 0 1-5 5H13Z"/>
    <path fill="#fff" d="M7 11h27v22q0 5 4 5H12q-5 0-5-5Z"/>
    <path d="M13 17h15M13 32h15m-5-9h5m-5 4h5"/><path fill="#7099ff" d="M13 22h6v6h-6z"/>`,
  fares: `<g transform="rotate(12 24 24)">
    <path d="m9 38 7-10-9-6 3-3 12 2 9-10q6-6 9-3 3 3-3 9l-10 9 2 12-3 3-6-9-10 7Z" fill="#fff"/>
    <path d="m15 36-2 5m-5-8 4-2m-3 7-3 3" stroke="#114e43"/>
  </g>`,
  calendar: `<rect x="8" y="10" width="32" height="29" rx="5" fill="#fff"/>
    <path d="M8 20v-5a5 5 0 0 1 5-5h22a5 5 0 0 1 5 5v5Z" fill="#ff8253"/>
    <path d="M16 7v7m16-7v7M17 29l4 4 9-9" stroke-width="3"/>`,
  files: `<path fill="#9570ed" d="M6 15q0-4 4-4h9l5 5h12q4 0 4 4v14q0 4-4 4H10q-4 0-4-4Z"/>
    <path fill="#fff" d="m6 35 4-12q.8-2 3-2h27q3 0 2 3l-4 12q-.8 2-3 2H9q-3 0-3-3Z"/>
    <path d="M16 27h9"/>`,
  kakao: `<path fill="#281d1d" stroke="none" d="M24 8C14 8 6 14.6 6 22.3c0 5 3.3 9.6 8.9 12.2l-2.3 6.7q-.3 1.4 1.2.6l8.6-5.1H24c10 0 18-6.4 18-14.4S34 8 24 8Z"/>
    <path d="M16 22.3h.2m7.7 0h.2m7.7 0h.2" stroke="#ffdf14" stroke-width="4"/>`,
  notes: `<g transform="rotate(7 24 24)"><path fill="#fff" d="M9 8h30v24l-9 9H9Z"/><path d="M30 41v-9h9" fill="#ffc600"/>
    <path d="M9 8h30v8H9Z" fill="#ffd440"/><path d="M15 23h17m-17 5h10"/></g>`,
  phone: `<g transform="rotate(-8 22 26)"><rect x="12" y="7" width="21" height="35" rx="5" fill="#fff"/><path d="M20 12h5"/>
    <rect x="16" y="18" width="13" height="8" rx="2.5" fill="#83e5c5"/><path d="M17 32h11m-11 4h6" stroke="#b9bdc9"/></g>
    <circle cx="35" cy="13" r="6.5" fill="#ff5a4f"/><path d="m33.6 11.2 1.8-1.2v6" stroke="#fff" stroke-width="2.4"/>`,
  start: `<circle cx="24" cy="24" r="16" fill="#fff"/><path d="M24 14v10l7 4" stroke-width="3"/><path d="m9 7-4 5M39 7l4 5" stroke-width="3"/>`
};

type Picture = keyof typeof pictures
const known: Record<string, Picture> = { 'phone-alert': 'phone', 'kakao-send': 'kakao', 'lotto-buy': 'lotto', 'hacker-news-top': 'news', 'weather-today': 'calendar' }
const plain: Record<string, IconName> = { web: 'globe', app: 'bolt', open: 'send', message: 'chat' }

/** The picture of a mini-app. One without its own gets the symbol of its kind. */
export function art(app: string, kind = 'web') {
  const own: Picture | undefined = app === 'start' ? 'start' : Object.hasOwn(known, app) ? known[app] : undefined
  if (!own) return `<span class="art art-${kind}" aria-hidden="true">${icon(plain[kind] ?? 'globe', 26)}</span>`
  return `<span class="art art-${own}" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none" stroke="#101013" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">${pictures[own]}</svg></span>`
}
