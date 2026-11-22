import { Atom, BarChart3, type LucideIcon, ChevronLeft, ChevronRight, CircleDotDashed, Clock3, Dna, FolderHeart, Library, PanelTop, Rows3, Ruler, Search, SlidersHorizontal, Star, Upload, Waves, X } from "lucide-react";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { seedCatalog } from "../../assets/catalog";
import { getAssetClassification, libraryClassification } from "../../assets/classification";
import { availableSciences, classificationCounts, drawingKinds, drawingStyles, getScience, getSubcategory } from "../../domain/assets/classification";
import { FormField } from "../../components/ui/FormField";
import { IconButton } from "../../components/ui/IconButton";
import { assetLibraryChangeEvent, loadAssetLibraryState, saveAssetLibraryState, toggleFavorite } from "../../domain/assets/libraryState";
import { searchAssets, type AssetFilters } from "../../domain/assets/search";
import type { AssetMetadata } from "../../domain/assets/schema";
import { PATH_BRUSH_KINDS, type PathBrushKind, type ScientificElementKind } from "../../domain/scientific/elements";
import { BrushIcon, BRUSH_LABELS } from "./BrushIcon";
import { t, dataText, type Locale } from "../../i18n/messages";
import { scienceLabel, subcategoryLabel } from '../../i18n/taxonomy';
import { translateText } from '../../i18n/runtime';
import { useAssetNames } from '../../i18n/useAssetNames';
import { DEFAULT_ASSET_FILTERS } from "./filters";
import { AssetGallery } from "./AssetGallery";
import { AssetDetails } from "./AssetDetails";
import { ScienceNavigationIcon } from "./ScienceNavigationIcon";
import "./assets.css";

type AssetScope = "all" | "favorites" | "recent" | "library";
type TileSize = "s" | "m" | "l";
const TILE_SIZE_KEY = "benchfig.assetTileSize";
const readTileSize = (): TileSize => { try { const value = window.localStorage.getItem(TILE_SIZE_KEY); return value === "m" || value === "l" ? value : "s"; } catch { return "s"; } };
const catalogById = new Map(seedCatalog.map(asset => [asset.id, asset]));
const sciences = availableSciences(libraryClassification);
const providers = [...new Set(seedCatalog.map(asset => asset.source.provider))].sort();
const licenses = [...new Set(seedCatalog.map(asset => asset.license.id))].sort();

interface AssetsPanelProps {
  active: boolean;
  locale: Locale; filters: AssetFilters; setFilters: (filters: AssetFilters) => void;
  onAdd: (asset: AssetMetadata) => void | Promise<void>;
  onInsertScientific: (kind: ScientificElementKind) => void | Promise<void>;
  onDrawBrush?: (brush: PathBrushKind) => void;
  onOpenStructure?: () => void;
  onCreateChart: () => void; onFile: (event: ChangeEvent<HTMLInputElement>) => void;
  onRequestFile?: () => void; onRevealSearch?: () => void;
  /** The figures filed in the Library folder, with their thumbnails when stored. */
  libraryFigures?: readonly { id: string; title: string; thumbnail?: string }[];
  canInsertFigure?: boolean;
  onInsertFigure?: (id: string) => void;
}

export function AssetsPanel({ active, locale, filters, setFilters, onAdd, onInsertScientific, onDrawBrush, onOpenStructure, onCreateChart, onFile, onRequestFile, onRevealSearch,
  libraryFigures = [], canInsertFigure = false, onInsertFigure }: AssetsPanelProps) {
  const names = useAssetNames();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const revealSearchRef = useRef(onRevealSearch); revealSearchRef.current = onRevealSearch;
  const pendingRef = useRef(new Set<string>());
  const [pendingAssets, setPendingAssets] = useState(new Set<string>());
  const [error, setError] = useState("");
  const [scope, setScope] = useState<AssetScope>("all");
  const [showFilters, setShowFilters] = useState(false);
  const [tileSize, setTileSize] = useState<TileSize>(readTileSize);
  const chooseTileSize = (size: TileSize) => { setTileSize(size); try { window.localStorage.setItem(TILE_SIZE_KEY, size); } catch { /* a per-browser convenience only */ } };
  const [showAllDrawings, setShowAllDrawings] = useState(false);
  const expandedCounts = useRef(new Map<string, number>());
  const [detailsAsset, setDetailsAsset] = useState<AssetMetadata | null>(null);
  const detailsReturnFocus = useRef<HTMLElement | null>(null);
  const [libraryState, setLibraryState] = useState(() => loadAssetLibraryState(window.localStorage));
  const deferredSearchFilters = useDeferredValue(filters);
  // Location changes must restore focus and scroll in the same commit as their
  // navigation rows. Defer search/filter work without replaying a navigation.
  const deferredFilters = filters.scienceId !== deferredSearchFilters.scienceId ||
    filters.subcategoryId !== deferredSearchFilters.subcategoryId ? filters : deferredSearchFilters;
  const resultsKey = JSON.stringify([scope, showAllDrawings, deferredFilters]);
  const resultsPending = deferredFilters !== filters;
  const scopedAssets = useMemo(() => scope === "all" ? seedCatalog : scope === "library" ? [] :
    (scope === "favorites" ? libraryState.favorites : libraryState.recent).flatMap(id => {
      const asset = catalogById.get(id); return asset ? [asset] : [];
    }), [scope, libraryState]);
  const results = useMemo(() => {
    const activeFilters = scope === "all" ? deferredFilters : { ...deferredFilters, scienceId: "", subcategoryId: "" };
    const matched = searchAssets(scopedAssets, activeFilters, scope !== "all", getAssetClassification, locale);
    return matched;
  }, [scopedAssets, deferredFilters, scope, locale, names.ready]);
  const concepts = useMemo(() => {
    if (scope !== "all") return results; // A favorite always addresses its chosen variant ID.
    const seen = new Set<string>();
    return results.filter(asset => { const id = getAssetClassification(asset.id)?.conceptId ?? asset.id;
      if (seen.has(id)) return false; seen.add(id); return true; });
  }, [results, scope]);
  const searching = Boolean(deferredFilters.query.trim());
  const scienceId = filters.scienceId ?? "";
  const subcategoryId = filters.subcategoryId ?? "";
  const science = getScience(scienceId);
  const subcategory = getSubcategory(scienceId, subcategoryId);
  const gallery = scope !== "all" || searching || showAllDrawings || Boolean(subcategoryId);
  const viewKey = [scope, scienceId, subcategoryId, showAllDrawings, searching ? "search" : "browse"].join("/");
  const scrollPositions = useRef(new Map<string, number>());
  const focusAfterNavigation = useRef("");
  const previousLocation = useRef({ viewKey, resultsKey });
  useLayoutEffect(() => {
    const target = focusAfterNavigation.current;
    if (target === "results") resultsRef.current?.focus({preventScroll:true});
    else if (target) resultsRef.current?.querySelector<HTMLButtonElement>('[data-navigation-id="'+target+'"]')?.focus({preventScroll:true});
    focusAfterNavigation.current = "";
    const container = resultsRef.current;
    if (container) {
      if (previousLocation.current.viewKey !== viewKey) container.scrollTop = scrollPositions.current.get(viewKey) ?? 0;
      else if (!resultsPending && previousLocation.current.resultsKey !== resultsKey) container.scrollTop = 0;
    }
    if (!resultsPending) previousLocation.current = { viewKey, resultsKey };
  }, [viewKey, resultsKey, resultsPending]);
  const moveLocation = (nextScience: string, nextCategory = "", allDrawings = false, focus = "") => {
    if (resultsRef.current) scrollPositions.current.set(viewKey, resultsRef.current.scrollTop);
    focusAfterNavigation.current = focus || "results";
    setShowAllDrawings(allDrawings);
    setFilters({ ...filters, scienceId: nextScience, subcategoryId: nextCategory, taxonomy: "", category: "" });
  };
  const updateFilter = (patch: Partial<AssetFilters>) => {
    if (resultsRef.current && patch.query !== undefined && Boolean(patch.query.trim()) !== searching)
      scrollPositions.current.set(viewKey, resultsRef.current.scrollTop);
    setFilters({ ...filters, ...patch });
  };
  const clearFilters = () => { setFilters({ ...DEFAULT_ASSET_FILTERS, query: filters.query, scienceId, subcategoryId, queryScope: filters.queryScope }); };
  const insertAsset = async (asset: AssetMetadata) => {
    if (pendingRef.current.has(asset.id)) return;
    pendingRef.current.add(asset.id); setPendingAssets(new Set(pendingRef.current)); setError("");
    try { await onAdd(asset); } catch { setError(t(locale,"insertFailed")); }
    finally { pendingRef.current.delete(asset.id); setPendingAssets(new Set(pendingRef.current)); }
  };
  const updateFavorite = (id: string) => {
    try { const next = saveAssetLibraryState(window.localStorage, toggleFavorite(loadAssetLibraryState(window.localStorage), id));
      setLibraryState(next); window.dispatchEvent(new Event(assetLibraryChangeEvent));
    } catch { setError(t(locale,"favoriteFailed")); }
  };
  useEffect(() => {
    const sync = () => setLibraryState(loadAssetLibraryState(window.localStorage));
    window.addEventListener("storage", sync); window.addEventListener(assetLibraryChangeEvent, sync);
    return () => { window.removeEventListener("storage", sync); window.removeEventListener(assetLibraryChangeEvent, sync); };
  }, []);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable) || document.querySelector("dialog[open]")) return;
      event.preventDefault(); searchInputRef.current?.focus();
      if (searchInputRef.current && document.activeElement !== searchInputRef.current) revealSearchRef.current?.();
    };
    window.addEventListener("keydown", focusSearch); return () => window.removeEventListener("keydown", focusSearch);
  }, []);
  const globalFiltered = useMemo(() => searchAssets(seedCatalog, { ...deferredFilters, query: "", scienceId: "", subcategoryId: "" }), [deferredFilters]);
  const filteredRecords = useMemo(() => globalFiltered.flatMap(asset => {
    const record = getAssetClassification(asset.id); return record ? [record] : [];
  }), [globalFiltered]);
  const renderNavigationRow = (id: string, label: string, targetScience: string, targetCategory = "") => {
    const counts = classificationCounts(filteredRecords, targetScience, targetCategory);
    return <button type="button" className="science-row" key={id} data-navigation-id={id} onClick={() => moveLocation(targetScience,targetCategory)}>
      <ScienceNavigationIcon scienceId={targetScience} subcategoryId={targetCategory} />
      <span><strong>{label}</strong><small>{translateText('conceptCount',locale,{count:counts.concepts})} · {translateText('drawingCount',locale,{count:counts.drawings})}</small></span><ChevronRight aria-hidden="true" />
    </button>;
  };
  const activeFilters = (["provider","license","kind","style","attribution","shareAlike"] as const).filter(key => filters[key] && filters[key] !== "all");
  const variantAssets = detailsAsset ? seedCatalog.filter(asset => getAssetClassification(asset.id)?.conceptId === getAssetClassification(detailsAsset.id)?.conceptId) : [];

  const tool = (key: string, label: string, Icon: LucideIcon, onClick: () => void, testId: string, hint = label) =>
    <button type="button" key={key} className="asset-tool" onClick={onClick} data-testid={testId} aria-label={label} title={hint}><Icon aria-hidden="true" /></button>;
  return <div className="left-panel science-assets-panel" data-tile-size={tileSize} onKeyDown={event => { if (event.key.startsWith("Arrow")) event.stopPropagation(); }}>
    <h2 className="visually-hidden">{t(locale,"assets")}</h2>
    <div className="asset-toolbar">
      <div className="search-control"><Search aria-hidden="true" /><input ref={searchInputRef} data-asset-search="" aria-label={t(locale,"searchAssets")}
        placeholder={translateText("Search {{count}} drawings", locale, { count: seedCatalog.length })} value={filters.query} maxLength={1000} onChange={event => updateFilter({query:event.currentTarget.value})} />
        {filters.query && <IconButton label={t(locale,"clearSearch")} onClick={() => updateFilter({query:""})}><X /></IconButton>}
      </div>
      <button type="button" className={"asset-tool" + (showFilters || activeFilters.length ? " active" : "")} aria-expanded={showFilters} aria-controls="asset-filter-grid"
        aria-label={t(locale,"filters") + (activeFilters.length ? " (" + activeFilters.length + ")" : "")} title={t(locale,"filters")} onClick={() => setShowFilters(value => !value)}>
        <SlidersHorizontal aria-hidden="true" />{activeFilters.length > 0 && <span className="asset-tool-badge">{activeFilters.length}</span>}</button>
      <button type="button" className="asset-tool" aria-label={t(locale,"importLocalSvg")} title={t(locale,"importLocalSvg")}
        onClick={onRequestFile ?? (() => fileInputRef.current?.click())}><Upload aria-hidden="true" /></button>
    </div>
    {Boolean(filters.query.trim()) && science && scope === "all" && <div className="search-scope" aria-label={t(locale,"queryScope")}>
      <button type="button" aria-pressed={filters.queryScope !== "current"} onClick={() => updateFilter({queryScope:"all"})}>{t(locale,"allSciences")}</button>
      <button type="button" aria-pressed={filters.queryScope === "current"} onClick={() => updateFilter({queryScope:"current"})}>{t(locale,subcategory ? "thisCategory" : "thisScience")}</button>
    </div>}
    {showFilters && <div className="filter-grid" id="asset-filter-grid">
        <FormField label={t(locale,"source")}><select value={filters.provider} onChange={event => updateFilter({provider:event.currentTarget.value})}><option value="">{t(locale,"all")}</option>{providers.map(value=><option key={value}>{value}</option>)}</select></FormField>
        <FormField label={t(locale,"license")}><select value={filters.license} onChange={event => updateFilter({license:event.currentTarget.value})}><option value="">{t(locale,"all")}</option>{licenses.map(value=><option key={value}>{value}</option>)}</select></FormField>
        <FormField label={t(locale,"attribution")}><select value={filters.attribution} onChange={event => updateFilter({attribution:event.currentTarget.value as AssetFilters["attribution"]})}><option value="all">{t(locale,"all")}</option><option value="required">{t(locale,"attributionRequired")}</option><option value="not-required">{t(locale,"noRequiredAttribution")}</option></select></FormField>
        <FormField label={t(locale,"shareAlike")}><select value={filters.shareAlike ?? "all"} onChange={event => updateFilter({shareAlike:event.currentTarget.value as AssetFilters["shareAlike"]})}>{(["all","included","excluded"] as const).map(value=><option key={value} value={value}>{t(locale,value)}</option>)}</select></FormField>
        <FormField label={t(locale,"kind")}><select value={filters.kind ?? ""} onChange={event => updateFilter({kind:event.currentTarget.value as AssetFilters["kind"]})}><option value="">{t(locale,"all")}</option>{drawingKinds.map(value=><option key={value} value={value}>{t(locale,value)}</option>)}</select></FormField>
        <FormField label={t(locale,"style")}><select value={filters.style ?? ""} onChange={event => updateFilter({style:event.currentTarget.value as AssetFilters["style"]})}><option value="">{t(locale,"all")}</option>{drawingStyles.map(value=><option key={value} value={value}>{t(locale,value)}</option>)}</select></FormField>
    </div>}
    <div className="asset-scope-row">
      <div className="asset-scopes" aria-label={t(locale,"assetViews")}>
        {([["all",Library,"allSciences"],["favorites",Star,"favorites"],["recent",Clock3,"recentAssets"],...(onInsertFigure ? [["library",FolderHeart,"Your Library"]] as const : [])] as const).map(([value,Icon,key]) => {
          const label = value === "library" ? translateText(key, locale) + (libraryFigures.length ? ` (${libraryFigures.length})` : "") : t(locale, key as "allSciences");
          return <button type="button" key={value} className={scope===value ? "active" : undefined} aria-pressed={scope===value} aria-label={label} title={label} onClick={() => setScope(value)}><Icon aria-hidden="true" /><span>{value === "all" ? t(locale,"all") : value === "library" ? translateText("Library", locale) : label}</span></button>;
        })}
      </div>
    </div>
    <div className="asset-tool-row" aria-label={t(locale,"scientificDrawing")} role="toolbar">
      {([["cell",CircleDotDashed,"cellTool"],["membrane",Waves,"membraneTool"]] as const).map(([kind,Icon,key]) => tool(kind, t(locale,key), Icon, () => void onInsertScientific(kind), "add-scientific-"+kind))}
      {onOpenStructure && tool("structure", t(locale,"structureTool"), Atom, onOpenStructure, "open-structure")}
      {([["dna",Dna,"dnaTool"],["gel",Rows3,"gelTool"],["panel",PanelTop,"panelTool"],["scale-bar",Ruler,"scaleBarTool"]] as const).map(([kind,Icon,key]) => tool(kind, t(locale,key), Icon, () => void onInsertScientific(kind), "add-scientific-"+kind))}
      {tool("chart", dataText(locale,"createPlot"), BarChart3, onCreateChart, "create-chart")}
    </div>
    {onDrawBrush && <div className="asset-tool-row asset-brush-row" role="toolbar" aria-label={translateText("Brushes", locale)}>
      {PATH_BRUSH_KINDS.map(kind => <button type="button" key={kind} className="asset-tool" data-testid={"draw-brush-" + kind}
        aria-label={translateText(BRUSH_LABELS[kind], locale)} title={translateText(BRUSH_LABELS[kind], locale) + " — " + translateText("Drag on the page to draw. End where you started for a closed ring.", locale)}
        onClick={() => onDrawBrush(kind)}><BrushIcon kind={kind} /></button>)}
    </div>}
    {scope === "all" && (science || showAllDrawings) && <nav className="library-breadcrumb" aria-label={t(locale,"libraryBreadcrumb")}>
      <button type="button" aria-label={t(locale,"back")} onClick={() => {
        if (subcategory) moveLocation(scienceId,"",false,"category-"+subcategoryId);
        else moveLocation("","",false,"science-"+scienceId);
      }}><ChevronLeft /></button>
      <button type="button" onClick={() => moveLocation("","",false,"science-"+scienceId)}>{t(locale,"allSciences")}</button>
      {science && <><span>/</span><button type="button" onClick={() => moveLocation(scienceId,"",false,"category-"+subcategoryId)}>{scienceLabel(scienceId, locale)}</button></>}
      {subcategory && <><span>/</span><span aria-current="page">{subcategoryLabel(scienceId, subcategoryId, locale)}</span></>}
    </nav>}
    {activeFilters.length > 0 && <div className="active-library-filters">{activeFilters.map(key => <button type="button" key={key} onClick={() => updateFilter({[key]:key==="attribution" || key==="shareAlike" ? "all" : ""})}>{t(locale,key === "provider" ? "source" : key)}: {filters[key]} ×</button>)}<button type="button" onClick={clearFilters}>{t(locale,"clearFilters")}</button></div>}
    {error && <p role="alert" className="asset-error">{error}</p>}
    <div ref={resultsRef} className="asset-results" tabIndex={-1} aria-busy={deferredFilters !== filters}
      onScroll={event => { if (!resultsPending) scrollPositions.current.set(viewKey, event.currentTarget.scrollTop); }}>
      {scope === "library" ? (libraryFigures.length ? <ul className="library-figure-grid">{libraryFigures.map(figure => <li key={figure.id}>
        <button type="button" disabled={!canInsertFigure} aria-label={translateText("Insert {{title}}", locale, { title: figure.title })}
          title={translateText("Insert {{title}}", locale, { title: figure.title })} onClick={() => onInsertFigure?.(figure.id)}>
          {figure.thumbnail ? <img src={figure.thumbnail} alt="" /> : <span className="figure-thumbnail" aria-hidden="true" />}
          <span>{figure.title}</span>
        </button></li>)}</ul>
        : <p className="library-figures-note">{translateText("Select objects and choose Save selection to Library to keep them here.", locale)}</p>) : <>
      <div className="asset-result-summary"><span aria-live="polite">{translateText('conceptCount',locale,{count:new Set(results.map(asset=>getAssetClassification(asset.id)?.conceptId ?? asset.id)).size})} · {translateText('drawingCount',locale,{count:results.length})}</span>
        <div className="tile-size" role="radiogroup" aria-label={translateText("Thumbnail size", locale)}>
        {(["s","m","l"] as const).map(size => <button type="button" key={size} role="radio" aria-checked={tileSize === size}
          aria-label={translateText(size === "s" ? "Small thumbnails" : size === "m" ? "Medium thumbnails" : "Large thumbnails", locale)} onClick={() => chooseTileSize(size)}>{size.toUpperCase()}</button>)}
      </div></div>
      {!gallery ? <div className="science-navigation">
        {!science && <button type="button" className="science-row" data-navigation-id="all-drawings" onClick={() => setShowAllDrawings(true)}><Library className="science-navigation-icon" aria-hidden="true" /><span>{t(locale,"allDrawings")}</span><ChevronRight aria-hidden="true" /></button>}
        {science ? science.subcategories.filter(category => classificationCounts(libraryClassification,science.id,category.id).drawings > 0)
          .map(category => renderNavigationRow("category-"+category.id,subcategoryLabel(science.id, category.id, locale),science.id,category.id))
          : sciences.map(item => renderNavigationRow("science-"+item.id,scienceLabel(item.id, locale),item.id))}
        {!science && <><h3>{t(locale,"sharedTools")}</h3>{getScience("shared")?.subcategories.map(category=>renderNavigationRow("shared-"+category.id,subcategoryLabel('shared', category.id, locale),"shared",category.id))}</>}
      </div> : !names.ready ? <p role={names.failed ? 'alert' : 'status'}>{names.failed ? translateText('The language could not be loaded. Please retry.', locale) : t(locale, 'loadingDrawing')}{names.failed && <button type="button" onClick={names.retry}>{translateText('Retry', locale)}</button>}</p> : concepts.length > 0 && <AssetGallery key={resultsKey} assets={concepts} locale={locale}
        enabled={active && !resultsPending} scrollRoot={resultsRef} initialCount={expandedCounts.current.get(resultsKey)}
        onExpand={count => expandedCounts.current.set(resultsKey, count)} favorites={libraryState.favorites} pendingAssets={pendingAssets}
        onFavorite={updateFavorite} onInsert={asset => void insertAsset(asset)}
        onDetails={(asset, button) => { detailsReturnFocus.current = button; setDetailsAsset(asset); }} />}
      {!results.length && <div className="empty-state"><Search /><p>{scopedAssets.length === 0 && scope !== "all" ? t(locale,scope === "favorites" ? "noFavoriteAssets" : "noRecentAssets") : t(locale,"filteredEmpty")}</p>
        <button type="button" onClick={clearFilters}>{t(locale,"clearFilters")}</button>
        {science && scope === "all" && <button type="button" onClick={() => { moveLocation("","",true); updateFilter({scienceId:"",subcategoryId:"",queryScope:"all"}); }}>{t(locale,"clearLocation")}</button>}
      </div>}
      </>}
      <p className="asset-pack-note">{t(locale,"libraryLicenseNote")}</p>
    </div>
    <input ref={fileInputRef} className="visually-hidden" type="file" accept="image/svg+xml,.svg" onChange={onFile} />
    {detailsAsset && <AssetDetails asset={detailsAsset} variants={variantAssets} locale={locale} returnFocus={detailsReturnFocus.current} pending={pendingAssets.has(detailsAsset.id)} onSelect={setDetailsAsset} onInsert={() => void insertAsset(detailsAsset)} onClose={() => setDetailsAsset(null)} />}
  </div>;
}
