import { useEffect, useRef, useState } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { product } from '../product';
import seo from '../../seo/locales.json' with { type: 'json' };
import { i18n, changeLanguage, currentLocale, translateText } from './runtime';
import { locales, localeFromPath, localePath, type Locale } from './registry';
import { flagImage } from './flags';

export const LANGUAGE_PREFERENCE_KEY = 'drawplotia:interface-language:v1';
function setMeta(key: string, value: string, attribute = 'name') {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (!element) { element = document.createElement('meta'); element.setAttribute(attribute, key); document.head.append(element); }
  element.content = value;
}
export function updateLanguageHead(locale: Locale) {
  const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  const origin = new URL(canonical?.href ?? product.siteOrigin).origin;
  if (![product.siteOrigin, product.legacySiteOrigin].includes(origin)) throw new Error('Unsupported SEO origin.');
  const copy = seo[locale], url = origin + localePath(locale);
  document.documentElement.lang = locale;
  const title = `${product.displayName} — ${copy.title}`;
  const description = copy.description.replaceAll('{product}', product.displayName);
  document.title = title;
  setMeta('description', description); setMeta('keywords', product.displayName + ', ' + copy.keywords);
  setMeta('og:title', title, 'property'); setMeta('og:description', description, 'property');
  setMeta('og:url', url, 'property'); setMeta('og:locale', copy.socialLocale, 'property');
  setMeta('twitter:title', title); setMeta('twitter:description', description);
  if (canonical) canonical.href = url;
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let request = 0;
    updateLanguageHead(currentLocale());
    const onHistory = () => {
      const locale = localeFromPath(window.location.pathname);
      const currentRequest = ++request;
      setFailed(false);
      if (locale) void changeLanguage(locale).then(committed => {
        if (committed) updateLanguageHead(locale);
      }).catch(() => {
        if (currentRequest !== request) return;
        // A failed chunk must not reload or discard a draft or undo history.
        window.history.replaceState(null, '', localePath(currentLocale()) + window.location.search + window.location.hash);
        setFailed(true);
      });
    };
    window.addEventListener('popstate', onHistory);
    return () => window.removeEventListener('popstate', onHistory);
  }, []);
  return <I18nextProvider i18n={i18n}>{children}{failed && <p role="alert">{translateText('The language could not be loaded. Please retry.')}</p>}</I18nextProvider>;
}

export function useLocale(): Locale {
  useTranslation('common', { useSuspense: false });
  return currentLocale();
}

/** Real links are crawlable and work without JS; enhanced clicks retain the editor. */
export function LanguagePicker() {
  const locale = useLocale();
  const [pending, setPending] = useState<Locale | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const selected = locales.find(item => item.code === locale)!;
  if (locales.length < 2) return null; // English-only instance: nothing to pick
  return <nav className="language-picker" aria-label={translateText('Language')} aria-busy={pending !== null}>
    <details>
      <summary aria-label={`${translateText('Language')}: ${selected.name}`} title={selected.name}>
        <img className="language-flag" src={flagImage(locale)} alt="" />
      </summary>
      <div className="language-picker-options">
        {locales.map(item => <a key={item.code} href={item.path} lang={item.code} hrefLang={item.code}
          aria-current={locale === item.code ? 'page' : undefined} aria-label={item.name} title={item.name}
          onClick={event => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault(); setPending(item.code); setFailed(false);
            const currentRequest = ++request.current;
            const details = event.currentTarget.closest('details');
            void changeLanguage(item.code).then(committed => {
              if (!committed) return;
              window.history.pushState(null, '', item.path + window.location.search + window.location.hash);
              updateLanguageHead(item.code);
              try { window.localStorage.setItem(LANGUAGE_PREFERENCE_KEY, item.code); } catch { /* Explicit URL remains authoritative. */ }
              if (details) details.open = false;
            }).catch(() => { if (currentRequest === request.current) setFailed(true); })
              .finally(() => { if (currentRequest === request.current) setPending(null); });
          }}><img className="language-flag" src={flagImage(item.code)} alt="" /></a>)}
      </div>
    </details>
    {failed && <span role="alert">{translateText('The language could not be loaded. Please retry.')}</span>}
  </nav>;
}
