import { useEffect, useId, useRef } from "react";
import { getSeedPreview } from "../../assets/previews";
import { getAssetClassification } from "../../assets/classification";
import type { AssetMetadata } from "../../domain/assets/schema";
import { getLicensePolicy } from "../../domain/licensing/licensePolicies";
import { t, type Locale } from "../../i18n/messages";
import { assetTitle, assetVariantTitle } from '../../i18n/assetNames';

interface AssetDetailsProps {
  asset: AssetMetadata; variants: AssetMetadata[]; locale: Locale; pending: boolean;
  returnFocus: HTMLElement | null;
  onSelect: (asset: AssetMetadata) => void; onInsert: () => void; onClose: () => void;
}
export function AssetDetails({ asset, variants, locale, pending, returnFocus, onSelect, onInsert, onClose }: AssetDetailsProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    // Safari need not focus a button on pointer activation. Remember the actual
    // Details trigger, then restore it after native modal teardown completes.
    const previous = returnFocus ?? document.activeElement;
    dialogRef.current?.showModal();
    return () => { queueMicrotask(() => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); }); };
  }, []);
  const classification = getAssetClassification(asset.id);
  const policy = getLicensePolicy(asset.license.id);
  const title = assetTitle(asset, locale);
  return <dialog ref={dialogRef} className="asset-detail-dialog" aria-labelledby={headingId} onClose={onClose}
    onKeyDown={event => { if (event.key.startsWith("Arrow")) event.stopPropagation(); }}>
    <header><h2 id={headingId}>{title}</h2><button type="button" onClick={onClose}>{t(locale, "closeDetails")}</button></header>
    <img className="asset-detail-preview" {...getSeedPreview(asset, true)} decoding="async" alt={title} />
    <p>{asset.description.replaceAll(asset.title, title)}</p>
    {variants.length > 1 && <label>{t(locale, "variant")}<select value={asset.id} onChange={event => {
      const selected = variants.find(variant => variant.id === event.currentTarget.value); if (selected) onSelect(selected);
    }}>{variants.map(variant => <option key={variant.id} value={variant.id}>{assetVariantTitle(variant, locale)} · {t(locale, getAssetClassification(variant.id)?.style ?? "flat")}</option>)}</select></label>}
    <dl>
      <dt>{t(locale, "source")}</dt><dd><a href={asset.source.sourceUrl} target="_blank" rel="noopener noreferrer">{asset.source.provider}</a></dd>
      <dt>{t(locale, "creator")}</dt><dd>{asset.creator.name}</dd>
      <dt>{t(locale, "license")}</dt><dd>{asset.license.url ? <a href={asset.license.url} target="_blank" rel="noopener noreferrer">{asset.license.name}</a> : asset.license.name}</dd>
      <dt>{t(locale, "obligations")}</dt><dd>{policy?.attributionRequired ? t(locale, "attributionRequired") : t(locale, "noRequiredAttribution")}{policy?.noticeRequired && ` · ${t(locale, "retainNotice")}`}{policy?.shareAlike && ` · ${t(locale, "shareAlikeObligation")}`}</dd>
      <dt>{t(locale, "style")}</dt><dd>{classification ? t(locale, classification.style) : t(locale, "notAssessed")}</dd>
      <dt>{t(locale, "standard")}</dt><dd>{classification?.standard ?? t(locale, "notSpecified")}</dd>
      <dt>{t(locale, "scientificReview")}</dt><dd>{classification?.scientificReview === "curator-reviewed" ? t(locale, "curatorReviewed") : t(locale, "notAssessed")}</dd>
    </dl>
    <p className="asset-pack-note">{t(locale, "scientificSuitability")}</p>
    <p>{asset.attribution.text}</p>
    {asset.attribution.modificationNotes && <p>{asset.attribution.modificationNotes}</p>}
    <button type="button" className="primary-button" disabled={pending} onClick={onInsert}>{t(locale, pending ? "loadingDrawing" : "addToCanvas")}</button>
  </dialog>;
}
