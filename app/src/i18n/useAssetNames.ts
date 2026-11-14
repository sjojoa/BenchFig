import { useEffect, useState } from 'react';
import { useLocale } from './LanguageProvider';
import { i18n, loadNamespace } from './runtime';

export function useAssetNames(enabled = true) {
  const locale = useLocale();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState({locale, ready: i18n.hasResourceBundle(locale, 'assets'), failed: false});
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setResult({locale, ready: i18n.hasResourceBundle(locale, 'assets'), failed: false});
    void loadNamespace(locale, 'assets').then(() => {
      if (active) setResult({locale, ready: true, failed: false});
    }).catch(() => {
      if (active) setResult({locale, ready: false, failed: true});
    });
    return () => { active = false; };
  }, [locale, enabled, attempt]);
  return {ready: i18n.hasResourceBundle(locale, 'assets') || result.locale === locale && result.ready,
    failed: result.locale === locale && result.failed, retry: () => setAttempt(value => value + 1)};
}
