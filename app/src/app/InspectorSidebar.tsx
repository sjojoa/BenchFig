import { uiText } from "../i18n/runtime";
import { FileCheck2, Layers3, SlidersHorizontal } from "lucide-react";
import type { InspectorTab } from "./types";
import type { PublicationCheck } from "../domain/licensing/attribution";
import type { OpenBioFigureProject } from "../domain/project/schema";
import type {
  FabricEditor,
  LayerSnapshot,
  SelectionSnapshot,
} from "../editor/FabricEditor";
import { LayersPanel } from "../features/inspector/LayersPanel";
import { PropertyInspector } from "../features/inspector/PropertyInspector";
import { LicensingPanel } from "../features/licensing/LicensingPanel";
import { PlotInspectorSection } from '../features/plots/PlotInspectorSection';
import type { PlotSpec } from '../domain/plots/spec';
import type { Locale } from '../i18n/messages';
import { artworkName } from '../i18n/assetNames';
import type { CommandSurface } from "../editor/commands";
import type { ReferencePoint } from "../domain/preferences/preferences";
import { useAssetNames } from '../i18n/useAssetNames';
import { objectPath } from "../domain/project/tree";
import { DisplayUnitContext } from "../components/ui/NumberField";

interface InspectorSidebarProps {
  tab: InspectorTab;
  project: OpenBioFigureProject;
  selection: SelectionSnapshot | null;
  layers: LayerSnapshot[];
  publication: PublicationCheck;
  styleLabel: string;
  layersLabel: string;
  getEditor: () => FabricEditor | null;
  commands: CommandSurface;
  referencePoint: ReferencePoint;
  onReferencePointChange: (point: ReferencePoint) => void;
  constrainProportions: boolean;
  onConstrainProportionsChange: (linked: boolean) => void;
  onTabChange: (tab: InspectorTab) => void;
  onExportAttributions: (format: "markdown" | "text") => void;
  onEditPlot: () => void;
  onUpdatePlot: (plot: PlotSpec) => void;
  locale: Locale;
  /** Groups open for editing, outermost first. */
  isolation: { id: string; name: string }[];
}

export function InspectorSidebar({
  tab,
  project,
  selection,
  layers,
  publication,
  styleLabel,
  layersLabel,
  getEditor,
  commands,
  referencePoint,
  onReferencePointChange,
  constrainProportions,
  onConstrainProportionsChange,
  onTabChange,
  onExportAttributions,
  onEditPlot,
  onUpdatePlot,
  locale,
  isolation,
}: InspectorSidebarProps) {
  useAssetNames(project.assets.length > 0);
  // Presentation-only overlay. The editor snapshots and exported project retain their names.
  const objectById = (id: string | null | undefined) => id ? objectPath(project.objects, id)?.at(-1) : undefined;
  const displayLayers = layers.map(layer => {
    const object = objectById(layer.id);
    return {...layer, name: artworkName(layer.name, object?.kind === 'svg' ? object.assetId : undefined, locale)};
  });
  const selectedObject = objectById(selection?.id);
  // The open groups, outermost first, then the page: each crumb leaves the groups inside it.
  const breadcrumb = isolation.length > 0 && (
    <nav className="isolation-breadcrumb" aria-label={uiText("Open groups")}>
      <ol>
        <li><button type="button" onClick={() => getEditor()?.exitGroup(true)}>{uiText("Page")}</button></li>
        {isolation.map((level, index) => (
          <li key={level.id}>
            {index === isolation.length - 1 ? <span aria-current="location">{level.name}</span>
              : <button type="button" onClick={() => getEditor()?.enterGroup(level.id)}>{level.name}</button>}
          </li>
        ))}
      </ol>
    </nav>
  );
  const displaySelection = selection ? {...selection,
    name: artworkName(selection.name, selectedObject?.kind === 'svg' ? selectedObject.assetId : undefined, locale)} : null;
  return (
    <DisplayUnitContext.Provider value={project.document.displayUnit}>
    <aside className="right-panel" aria-label={uiText("Figure inspector")}>
      <div
        className="inspector-tabs"
        role="tablist"
        aria-label={uiText("Inspector panels")}
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "properties"}
          onClick={() => onTabChange("properties")}
        >
          <SlidersHorizontal />
          {styleLabel}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "layers"}
          onClick={() => onTabChange("layers")}
        >
          <Layers3 />
          {layersLabel}
          <span>{layers.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "licensing"}
          onClick={() => onTabChange("licensing")}
        >
          <FileCheck2 />{uiText("License")}{(publication.incompleteCount > 0 || publication.requiresLicenseReview) && (
            <i className="tab-flag">
              <span className="visually-hidden">{uiText("needs review")}</span>
            </i>
          )}
        </button>
      </div>
      {tab !== "licensing" && breadcrumb}
      {tab === "properties" && (
        <>
        {selection?.plot && <PlotInspectorSection selection={selection} locale={locale} onEdit={onEditPlot} onUpdate={onUpdatePlot} />}
        <PropertyInspector
          selection={displaySelection}
          layers={displayLayers}
          commands={commands}
          referencePoint={referencePoint}
          onReferencePointChange={onReferencePointChange}
          constrainProportions={constrainProportions}
          onConstrainProportionsChange={onConstrainProportionsChange}
          swatches={project.styles.colors}
        />
        </>
      )}
      {tab === "layers" && (
        <LayersPanel
          layers={displayLayers}
          onSelect={(id) => getEditor()?.select(id)}
          onToggle={(id, field) => getEditor()?.toggleLayer(id, field)}
          onMove={(id, direction) => getEditor()?.moveLayerBy(id, direction)}
          onSetState={(ids, field, value) => getEditor()?.setLayerState(ids, field, value)}
          onDrop={(id, targetId, zone) => getEditor()?.dropLayer(id, targetId, zone)}
          onOpen={(id) => getEditor()?.enterGroup(id)}
        />
      )}
      {tab === "licensing" && (
        <LicensingPanel project={project} locale={locale} onDownload={onExportAttributions} />
      )}
    </aside>
    </DisplayUnitContext.Provider>
  );
}
