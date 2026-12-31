import type { Activity, Question } from '../core/bridge'
import type { TextKey } from '../core/catalog'
import { format, type Block } from '../core/format'

/** The words that the speech bubble and the dashboard share. */

const questions: Record<Question['doing'], TextKey> = { clicking: 'askClick', sending: 'askSend', using: 'askApp', acting: 'askAct', installing: 'askInstall', scheduling: 'askSchedule', late: 'askLate', saving: 'askSave', viewing: 'askView', downloading: 'askDownload', uploading: 'askUpload', recalling: 'askRecall', handing: 'askHand', checking: 'askCheck', sharing: 'askShare', folder: 'askFolder', account: 'askAccount' }
/** What "always" would allow from then on, where the question itself does not show it. */
const notes: Partial<Record<Question['doing'], TextKey>> = { sharing: 'noteShare', downloading: 'noteDownload', viewing: 'noteView', clicking: 'noteClick', uploading: 'noteFolder' }
const doings: Record<Activity['doing'], TextKey> = {
  opening: 'doingOpening', reading: 'doingReading', clicking: 'doingClicking', typing: 'doingTyping', acting: 'doingActing', waiting: 'doingWaiting',
}

export const stepWords = ({ doing, host }: Activity, say: (key: TextKey) => string) => say(doings[doing]).replace('{site}', () => host)

export interface QuestionWords {
  title: string; about: string; host: string; note?: string
  /** Missing where Zap asks every time. */
  always?: string
  yes: string; no: string
  /** A website can bring this up at any moment, so Enter must not say "always" by accident. */
  sudden: boolean
}

export function questionWords(question: Question, say: (key: TextKey) => string): QuestionWords {
  const { doing, name, text, days, remember, folder = '', site = question.host } = question
  const note = remember ? notes[doing] : undefined
  return {
    title: say(questions[doing]),
    about: text !== undefined ? `“${text}” → ${name || '?'}` : doing === 'recalling' && !name ? say('allPages') : doing === 'clicking' && !name.trim() ? say('nameless') : `“${name || '?'}”`,
    host: days ? say('lastDays').replace('{days}', String(days)) : [question.price, question.host].filter(Boolean).join(' · '),
    note: note && say(note).replace(/\{(folder|site)\}/g, (_, part) => (part === 'folder' ? folder : site)),
    always: remember ? say(doing === 'uploading' ? 'askFind' : 'askAlways') : undefined,
    yes: say(doing === 'uploading' ? 'askPick' : doing === 'folder' ? 'pickFolder' : doing === 'handing' || doing === 'checking' ? 'askDone' : remember ? 'askOnce' : 'askYes'),
    no: say('askNo'),
    sudden: ['downloading', 'sharing', 'uploading'].includes(doing),
  }
}

/** Draws an answer. Everything goes in as words, never as HTML. */
export function draw(answer: string | Block[], openLink: (url: string) => void): HTMLElement[] {
  return (typeof answer === 'string' ? format(answer) : answer).map(({ kind, mark, inner, gap, spans }) => {
    const row = document.createElement('div')
    row.className = [kind, inner && 'inner', gap && 'gap'].filter(Boolean).join(' ')
    if (mark) row.dataset.mark = mark
    row.append(...spans.map(({ text, bold, code, url }) => {
      if (!bold && !code && !url) return text
      const part = document.createElement(url ? 'button' : bold ? 'strong' : 'code')
      part.textContent = text
      if (url) {
        part.className = 'link'
        part.title = url
        part.addEventListener('click', () => openLink(url))
      }
      return part
    }))
    return row
  })
}
