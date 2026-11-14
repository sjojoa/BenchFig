import type { AssetMetadata } from '../domain/assets/schema';
import { currentLocale, i18n, translateText } from './runtime';
import type { Locale } from './registry';

const originals = new Map<string, string>();
/** Called by the lazy, app-owned catalog. Never changes source or project metadata. */
export function registerAssetNames(catalog: Pick<AssetMetadata, 'id' | 'title'>[]) {
  for (const asset of catalog) originals.set(asset.id, asset.title);
}
export function assetTitle(asset: Pick<AssetMetadata, 'id' | 'title'>, locale: Locale = currentLocale()): string {
  if (originals.get(asset.id) !== asset.title || !i18n.isInitialized) return asset.title;
  const value: unknown = i18n.getResource(locale, 'assets', asset.id);
  if (i18n.hasResourceBundle(locale, 'assets') && typeof value !== 'string')
    throw new Error('Missing translated image name: ' + locale + '/' + asset.id);
  return typeof value === 'string' ? value : translateText('Loading drawing…', locale);
}
export function assetVariantTitle(asset: Pick<AssetMetadata, 'id' | 'title'>, locale: Locale): string {
  if (originals.get(asset.id) !== asset.title) return asset.title;
  const value: unknown = i18n.getResource(locale, 'assets', asset.id + '@variant');
  return typeof value === 'string' ? value : assetTitle(asset, locale);
}
/** User-renamed layers and local imports keep their exact names. */
export function artworkName(name: string, assetId: string | undefined, locale: Locale = currentLocale()): string {
  return assetId && originals.get(assetId) === name ? assetTitle({id: assetId, title: name}, locale) : name;
}
