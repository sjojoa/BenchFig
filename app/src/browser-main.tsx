import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initializeLanguage } from './i18n/runtime';
import { localeFromPath } from './i18n/registry';
import { LanguageProvider } from './i18n/LanguageProvider';
import { applyAppearancePreferences, loadPreferences } from "./domain/preferences/preferences";
import "./design-system.css";
import "./styles.css";
import "./product-surfaces.css";
import "./print.css";

applyAppearancePreferences(loadPreferences(window.localStorage));
await initializeLanguage(localeFromPath(window.location.pathname) ?? 'en');
// Font faces use font-display: swap; slow font downloads must not block the app.
createRoot(document.getElementById("root")!).render(<LanguageProvider><App /></LanguageProvider>);
// Offline installation awaits digest-checked manifests and a safe update lifecycle.
