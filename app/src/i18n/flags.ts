import type { Locale } from './registry';

// App-owned SVGs render consistently on Windows, where flag emoji may show letters.
const stripes = (colors: string[], vertical = false) => colors.map((color, index) =>
  `<rect x="${vertical ? index * 10 : 0}" y="${vertical ? 0 : index * 20 / colors.length}" width="${vertical ? 10 : 30}" height="${vertical ? 20 : 20 / colors.length}" fill="${color}"/>`).join('');
const drawings: Record<Locale, string> = {
  en: '<rect width="30" height="20" fill="#012169"/><path d="M0 0L30 20M30 0L0 20" stroke="#fff" stroke-width="5"/><path d="M0 0L30 20M30 0L0 20" stroke="#c8102e" stroke-width="2"/><path d="M15 0V20M0 10H30" stroke="#fff" stroke-width="7"/><path d="M15 0V20M0 10H30" stroke="#c8102e" stroke-width="4"/>',
  fr: stripes(['#002654', '#fff', '#ed2939'], true),
  es: '<rect width="30" height="20" fill="#aa151b"/><rect y="5" width="30" height="10" fill="#f1bf00"/><rect x="8" y="8" width="4" height="5" rx="1" fill="#aa151b"/>',
  pt: '<rect width="30" height="20" fill="#009739"/><path d="M15 2L28 10L15 18L2 10Z" fill="#fedf00"/><circle cx="15" cy="10" r="5" fill="#002776"/><path d="M10 8Q15 7 20 11" fill="none" stroke="#fff" stroke-width="1"/>',
  de: stripes(['#000', '#dd0000', '#ffce00']),
  it: stripes(['#009246', '#fff', '#ce2b37'], true),
  fi: '<rect width="30" height="20" fill="#fff"/><path d="M10 0V20M0 10H30" stroke="#003580" stroke-width="5"/>',
  pl: stripes(['#fff', '#dc143c']),
  ru: stripes(['#fff', '#0039a6', '#d52b1e']),
};
export const flagImage = (locale: Locale) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20">${drawings[locale]}</svg>`);
