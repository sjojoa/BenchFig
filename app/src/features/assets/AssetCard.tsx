import { FilePlus2, Info, Star } from "lucide-react";
import { getSeedPreview } from "../../assets/previews";
import type { AssetMetadata } from "../../domain/assets/schema";
import { getAssetClassification } from "../../assets/classification";
import { t, type Locale } from "../../i18n/messages";
import { assetTitle } from '../../i18n/assetNames';

interface AssetCardProps {
  asset: AssetMetadata; locale: Locale; favorite: boolean; pending: boolean; loadPreview: boolean;
  onFavorite: () => void; onInsert: () => void; onDetails: (button: HTMLButtonElement) => void;
}
export function AssetCard({ asset, locale, favorite, pending, loadPreview, onFavorite, onInsert, onDetails }: AssetCardProps) {
  const placement = getAssetClassification(asset.id)?.primaryPlacement;
  const title = assetTitle(asset, locale);
  return <article className="asset-card" data-asset-id={asset.id} title={title} draggable aria-busy={pending}
    onDragStart={event => {
      event.dataTransfer.clearData(); event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData("application/x-openbiofigure-asset", asset.id);
    }} onDoubleClick={event => {
      if (!(event.target as HTMLElement).closest("button")) onInsert();
    }}>
    <div className="asset-thumb" aria-hidden="true">
      {loadPreview && <img {...getSeedPreview(asset)} decoding="async" loading="lazy" alt="" draggable={false} />}
      {asset.license.attributionRequired && <span className="credit-flag">{t(locale, "credit")}</span>}
    </div>
    <div className="asset-card-copy">
      <strong>{title}</strong>
      {placement && <small>{scienceLabel(placement.scienceId,locale)} · {subcategoryLabel(placement.scienceId,placement.subcategoryId,locale)}</small>}
      {pending && <span role="status">{t(locale, "loadingDrawing")}</span>}
    </div>
    <div className="asset-actions">
      <button type="button" className={`asset-favorite${favorite ? " active" : ""}`} aria-pressed={favorite}
        aria-label={`${t(locale, "favoriteAsset")}: ${title}`} onClick={onFavorite}><Star /></button>
      <button type="button" className="asset-details" aria-label={`${t(locale, "details")}: ${title}`} onClick={event => onDetails(event.currentTarget)}><Info /></button>
      <button type="button" className="asset-add" disabled={pending} aria-label={`${t(locale, "addToCanvas")}: ${title}`} onClick={onInsert}><FilePlus2 /></button>
    </div>
  </article>;
}
import { scienceLabel, subcategoryLabel } from '../../i18n/taxonomy';
