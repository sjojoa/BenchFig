import registry from './locales.json' with { type: 'json' };

export const LOCALE_CODES = ['en', 'fr', 'es', 'pt', 'de', 'it', 'fi', 'pl', 'ru'] as const;
export type Locale = typeof LOCALE_CODES[number];
/** Portable v4 projects retain this original enum; interface language is separate. */
export type ProjectLocale = 'en' | 'fr';
export const locales = registry as Array<{ code: Locale; name: string; path: string; intl: string }>;
// English-only instance: locales.json lists only 'en', so a saved 'fr' preference falls back to English.
export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' && locales.some(item => item.code === value);
export const localePath = (locale: Locale, kind: 'app' | 'help' = 'app') =>
  locales.find(item => item.code === locale)!.path + (kind === 'help' ? 'help.html' : '');
export const localeFromPath = (path: string): Locale | null =>
  locales.find(item => item.path === path || (item.code !== 'en' && item.path.slice(0, -1) === path))?.code ?? null;
export const intlLocale = (locale: Locale) => locales.find(item => item.code === locale)!.intl;
