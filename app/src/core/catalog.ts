import file from '../../../locales/catalog.json'

export const languages = ['en', 'ko'] as const
export type Language = (typeof languages)[number]
export type TextKey = keyof typeof file.languages.en

type Tables = Record<string, Partial<Record<string, string>>>

/** Missing translations fall back to English. */
export function text(key: TextKey, language: Language, tables: Tables = file.languages): string {
  return tables[language]?.[key] ?? tables[file.defaultLanguage]?.[key] ?? key
}
