import { createInstance } from 'i18next';
import { isLocale, type Locale } from './registry';
import type english from './resources/en/common.json';

export type UiKey = keyof typeof english;
export const i18n = createInstance();
// Only the selected language is fetched. Hashed JSON URLs avoid the browser's
// permanent failed-module cache, so a transient download failure is retryable
// without reloading the editor and losing a draft.
const resourceUrls = import.meta.env ? import.meta.glob('./resources/*/{common,data,assets}.json',
  {query: '?url', import: 'default', eager: true}) as Record<string, string> : {};
let activeLocale: Locale = 'en';
let languageRequest = 0;
const loaded = new Map<string, Promise<void>>();
const namespaces = new Set(['common', 'data']);

export function currentLocale(): Locale { return activeLocale; }
export async function loadNamespace(locale: Locale, namespace: 'common' | 'data' | 'assets') {
  namespaces.add(namespace);
  const id = locale + '/' + namespace;
  if (!loaded.has(id)) {
    const url = resourceUrls[`./resources/${id}.json`];
    if (!url) throw new Error('Missing bundled language resource: ' + id);
    const pending = fetch(url).then(async response => {
      if (!response.ok) throw new Error('Language resource could not be loaded.');
      const text = await response.text();
      if (text.length > 1_000_000) throw new Error('Language resource exceeds its limit.');
      const resource: unknown = JSON.parse(text);
      if (!resource || typeof resource !== 'object' || Array.isArray(resource) ||
        Object.keys(resource).length > 4000 || Object.entries(resource).some(([key,value]) =>
          key.length > 1000 || typeof value !== 'string' || !value || value.length > 10_000))
        throw new Error('Invalid language resource.');
      i18n.addResourceBundle(locale, namespace, resource, true, true);
    }).catch(error => { loaded.delete(id); throw error; });
    loaded.set(id, pending);
  }
  await loaded.get(id);
}

export async function initializeLanguage(locale: Locale) {
  await i18n.init({ lng: 'en', fallbackLng: false, resources: {}, defaultNS: 'common',
    keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false },
    returnEmptyString: false });
  await changeLanguage(locale);
}

/** Latest request wins; a pending language never changes document content or identity. */
export async function changeLanguage(locale: Locale): Promise<boolean> {
  if (!isLocale(locale)) throw new Error('Unsupported interface language.');
  const request = ++languageRequest;
  await Promise.all([...namespaces].map(namespace => loadNamespace(locale, namespace as 'common' | 'data' | 'assets')));
  if (request !== languageRequest) return false;
  // Resources are loaded first, so changeLanguage settles synchronously without an English flash.
  activeLocale = locale;
  await i18n.changeLanguage(locale);
  return request === languageRequest;
}

export function translateText(text: string, locale: Locale = activeLocale,
  parameters: Record<string, string | number> = {}, namespace = 'common'): string {
  return i18n.isInitialized ? String(i18n.t(text, { lng: locale, ns: namespace, defaultValue: text, ...parameters })) : text;
}
export const uiText = (key: UiKey, parameters: Record<string, string | number> = {}) =>
  translateText(key, activeLocale, parameters);
