import overlay from './taxonomy.json' with { type: 'json' };
import type { Locale } from './registry';
type Labels = Record<Locale, string>;
const labels: Record<string, Labels> = overlay;
export const scienceLabel = (scienceId: string, locale: Locale) => labels[scienceId]?.[locale] ?? scienceId;
export const subcategoryLabel = (scienceId: string, subcategoryId: string, locale: Locale) => labels[scienceId+'/'+subcategoryId]?.[locale] ?? subcategoryId;
export const taxonomySearchTerms = (scienceId: string, subcategoryId: string) => [
  ...Object.values(labels[scienceId] ?? {}), ...Object.values(labels[scienceId+'/'+subcategoryId] ?? {}),
];
