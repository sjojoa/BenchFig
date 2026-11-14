import { useEffect, useRef, useState, type RefObject } from "react";
import type { AssetMetadata } from "../../domain/assets/schema";
import { t, type Locale } from "../../i18n/messages";
import { AssetCard } from "./AssetCard";

const BATCH_SIZE = 12;

interface AssetGalleryProps {
  assets: AssetMetadata[]; locale: Locale; enabled: boolean;
  scrollRoot: RefObject<HTMLDivElement | null>;
  initialCount?: number; onExpand: (count: number) => void;
  favorites: string[]; pendingAssets: Set<string>;
  onFavorite: (id: string) => void; onInsert: (asset: AssetMetadata) => void;
  onDetails: (asset: AssetMetadata, button: HTMLButtonElement) => void;
}

/** Mounted only for an opened section or a result list, keyed by its filters. */
export function AssetGallery({ assets, locale, enabled, scrollRoot, initialCount, onExpand,
  favorites, pendingAssets, onFavorite, onInsert, onDetails }: AssetGalleryProps) {
  const [count, setCount] = useState(initialCount ?? BATCH_SIZE);
  const [previewIds, setPreviewIds] = useState(new Set<string>());
  const requestedPreviews = useRef(new Set<string>());
  const gridRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const shown = Math.min(count, assets.length);

  useEffect(() => { onExpand(count); }, [count, onExpand]);
  useEffect(() => {
    const root = scrollRoot.current;
    if (!enabled || !root) return;
    let current = true;
    // Native image lazy-loading may fetch far below a nested scroll panel.
    // Do not put URLs in the DOM until their cards approach this panel's viewport.
    const observer = new IntersectionObserver(entries => {
      if (!current) return;
      let changed = false;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        if (entry.target === moreRef.current) {
          // Keep the explicit button usable without moving a keyboard user's focus.
          if (entry.target.contains(document.activeElement)) continue;
          observer.unobserve(entry.target);
          setCount(value => Math.min(value + BATCH_SIZE, assets.length));
        } else {
          const id = entry.target.getAttribute("data-asset-id");
          if (id && !requestedPreviews.current.has(id)) {
            requestedPreviews.current.add(id); changed = true;
          }
          observer.unobserve(entry.target);
        }
      }
      if (changed) setPreviewIds(new Set(requestedPreviews.current));
    }, { root, rootMargin: "120px 0px" });
    for (const card of gridRef.current?.querySelectorAll("[data-asset-id]") ?? []) {
      if (!requestedPreviews.current.has(card.getAttribute("data-asset-id")!)) observer.observe(card);
    }
    if (moreRef.current) observer.observe(moreRef.current);
    return () => { current = false; observer.disconnect(); };
  }, [assets, enabled, scrollRoot, shown]);

  return <>
    <p className="gallery-page-status">{t(locale, "showing")} 1–{shown} / {assets.length}</p>
    <div ref={gridRef} className="asset-shelf-grid">
      {assets.slice(0, shown).map(asset => <AssetCard key={asset.id} asset={asset} locale={locale}
        loadPreview={enabled && previewIds.has(asset.id)} favorite={favorites.includes(asset.id)} pending={pendingAssets.has(asset.id)}
        onFavorite={() => onFavorite(asset.id)} onInsert={() => onInsert(asset)} onDetails={button => onDetails(asset, button)} />)}
    </div>
    {shown < assets.length && <div ref={moreRef} className="library-pagination">
      <button type="button" disabled={!enabled} onClick={() => setCount(value => Math.min(value + BATCH_SIZE, assets.length))}>
        {t(locale, "loadMore")}
      </button>
    </div>}
  </>;
}
