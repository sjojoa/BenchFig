import { X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { translateText, uiText } from "../../i18n/runtime";
import type { ExportSettings, OpenBioFigureProject } from "../../domain/project/schema";
import { exportFileName, formatMm, pixelsAtDpi, type ExportRegion } from "../../domain/export/physical";
import { JOURNAL_CHECKS, preflight, type JournalCheck } from "../../domain/export/preflight";
import { INPUT_LIMITS } from "../../domain/security/input";
import { safeFileStem } from "../../domain/export/exporters";
import { IconButton } from "../ui/IconButton";
import { useDialogBehavior } from "./useDialogBehavior";

type Row = ExportSettings["rows"][number];

interface ExportDialogProps {
  project: OpenBioFigureProject;
  /** The page or a top-level group's box, as the editor measures it now. */
  regionOf: (id: string | null) => ExportRegion;
  readOnly: boolean;
  onClose: () => void;
  onExport: (settings: ExportSettings) => void;
  /** Selects an object named by the publication check. */
  onSelect: (objectId: string) => void;
}

/**
 * Exports the whole figure or chosen top-level panels in one or more formats at a physical size.
 * The rows, scope and panels are saved with the figure. The publication check is advisory: it names
 * small text, low-resolution images and objects beyond the page, and export always proceeds.
 */
export function ExportDialog({ project, regionOf, readOnly, onClose, onExport, onSelect }: ExportDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  useDialogBehavior(dialogRef, onClose);
  const [settings, setSettings] = useState<ExportSettings>(() => structuredClone(project.document.export));
  const panels = project.objects.filter(object => object.kind === "group");
  const regions = useMemo(() => {
    try { return settings.scope === "figure" ? [regionOf(null)] : settings.regions.map(id => regionOf(id)); }
    catch { return []; }
  }, [settings.scope, settings.regions, regionOf]);
  const [journal, setJournal] = useState<JournalCheck>("general");
  const findings = useMemo(() => { const { minFontPt, minImageDpi } = JOURNAL_CHECKS[journal];
    return settings.scope === "figure" ? preflight(project, { minFontPt, minImageDpi })
      : settings.regions.flatMap(id => preflight(project, { regionId: id, minFontPt, minImageDpi })); }, [project, settings.scope, settings.regions, journal]);
  const stem = safeFileStem(project.metadata.title);
  const tooLarge = (region: ExportRegion, row: Row) => row.format === "png" &&
    (pixelsAtDpi(region.width, row.dpi) > INPUT_LIMITS.pngSide || pixelsAtDpi(region.height, row.dpi) > INPUT_LIMITS.pngSide ||
      pixelsAtDpi(region.width, row.dpi) * pixelsAtDpi(region.height, row.dpi) > INPUT_LIMITS.pngPixels);
  const blocked = !regions.length || regions.some(region => settings.rows.some(row => tooLarge(region, row)));
  const setRow = (index: number, row: Partial<Row>) =>
    setSettings(current => ({ ...current, rows: current.rows.map((item, position) => position === index ? { ...item, ...row } : item) }));
  const togglePanel = (id: string, on: boolean) => setSettings(current => ({ ...current,
    regions: on ? [...current.regions.filter(item => item !== id), id] : current.regions.filter(item => item !== id) }));
  const findingText = (kind: string, value: number) => kind === "small-text" ? uiText("Text prints at {{points}} pt", { points: value })
    : kind === "low-resolution" ? uiText("Image prints at {{dpi}} dpi", { dpi: value }) : uiText("Extends beyond the page");

  return (
    <div className="dialog-backdrop" role="presentation">
      <section ref={dialogRef} className="dialog export-dialog" role="dialog" aria-modal="true" aria-labelledby="export-dialog-title">
        <div className="dialog-header">
          <h2 id="export-dialog-title">{uiText("Export")}</h2>
          <IconButton label={uiText("Close dialog")} onClick={onClose}><X /></IconButton>
        </div>

        <fieldset className="export-scope">
          <legend>{uiText("What to export")}</legend>
          <label><input type="radio" name="export-scope" checked={settings.scope === "figure"}
            onChange={() => setSettings(current => ({ ...current, scope: "figure" }))} /> {uiText("Whole figure")}</label>
          <label><input type="radio" name="export-scope" checked={settings.scope === "panels"} disabled={!panels.length}
            onChange={() => setSettings(current => ({ ...current, scope: "panels", regions: current.regions.length ? current.regions : panels.map(panel => panel.id) }))} /> {uiText("Panels")}</label>
          {settings.scope === "panels" && (
            <div className="export-panels">
              <button type="button" className="button" onClick={() => setSettings(current => ({ ...current, regions: panels.map(panel => panel.id) }))}>{uiText("All panels")}</button>
              {panels.map(panel => (
                <label key={panel.id}><input type="checkbox" checked={settings.regions.includes(panel.id)}
                  onChange={event => togglePanel(panel.id, event.currentTarget.checked)} /> {panel.name}</label>
              ))}
            </div>
          )}
        </fieldset>

        <table className="export-rows">
          <caption>{uiText("Files")}</caption>
          <thead><tr><th scope="col">{uiText("File format")}</th><th scope="col">{uiText("Resolution (dpi)")}</th><th scope="col">{uiText("Background")}</th><th scope="col">{uiText("File name suffix")}</th><th scope="col"><span className="visually-hidden">{uiText("Remove")}</span></th></tr></thead>
          <tbody>
            {settings.rows.map((row, index) => (
              <tr key={index}>
                <td><select aria-label={uiText("File format")} value={row.format} onChange={event => setRow(index, { format: event.currentTarget.value as Row["format"] })}>
                  <option value="png">PNG</option><option value="svg">SVG</option><option value="pdf">PDF</option></select></td>
                <td><input type="number" aria-label={uiText("Resolution (dpi)")} min={72} max={2400} step={1} value={row.dpi} disabled={row.format !== "png"}
                  onChange={event => { const dpi = Math.round(event.currentTarget.valueAsNumber); if (Number.isFinite(dpi)) setRow(index, { dpi: Math.min(2400, Math.max(72, dpi)) }); }} /></td>
                <td><select aria-label={uiText("Background")} value={row.background} onChange={event => setRow(index, { background: event.currentTarget.value as Row["background"] })}>
                  <option value="page">{uiText("Page color")}</option><option value="transparent">{uiText("Transparent")}</option></select></td>
                <td><input type="text" aria-label={uiText("File name suffix")} maxLength={32} value={row.suffix}
                  onChange={event => setRow(index, { suffix: event.currentTarget.value.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) })} /></td>
                <td><button type="button" className="button" disabled={settings.rows.length < 2}
                  onClick={() => setSettings(current => ({ ...current, rows: current.rows.filter((_, position) => position !== index) }))}>{uiText("Remove")}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="button" disabled={settings.rows.length >= 8}
          onClick={() => setSettings(current => ({ ...current, rows: [...current.rows, { format: "png", dpi: 600, suffix: "", background: "page" }] }))}>{uiText("Add file")}</button>

        <ul className="export-plan" aria-label={uiText("Files to write")}>
          {regions.flatMap(region => settings.rows.map((row, index) => (
            <li key={`${region.id ?? "page"}-${index}`} className={tooLarge(region, row) ? "is-error" : undefined}>
              <code>{exportFileName(stem, region, row)}</code>{" "}
              {`${formatMm(region.width)} × ${formatMm(region.height)} mm`}
              {row.format === "png" && ` · ${pixelsAtDpi(region.width, row.dpi)} × ${pixelsAtDpi(region.height, row.dpi)} px`}
              {tooLarge(region, row) && <> · {uiText("Too large; lower the resolution.")}</>}
            </li>
          )))}
        </ul>

        <section className="export-preflight" aria-labelledby="export-preflight-title">
          <h3 id="export-preflight-title">{uiText("Publication check")}</h3>
          <p>{uiText("Advisory only; it does not replace the license and credits check, and export always proceeds.")}</p>
          <label>{uiText("Check against")} <select value={journal} onChange={event => setJournal(event.currentTarget.value as JournalCheck)}>
            {(Object.entries(JOURNAL_CHECKS) as [JournalCheck, (typeof JOURNAL_CHECKS)[JournalCheck]][]).map(([id, item]) => <option key={id} value={id}>{translateText(item.label)}</option>)}
          </select></label>
          {findings.length ? (
            <ul>
              {findings.map((finding, index) => (
                <li key={`${finding.objectId}-${finding.kind}-${index}`}>
                  <button type="button" className="link-button" onClick={() => onSelect(finding.objectId)}>{finding.name}</button>
                  {": "}{findingText(finding.kind, finding.value)}
                </li>
              ))}
            </ul>
          ) : <p role="status">{uiText("No publication issues found.")}</p>}
        </section>

        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>{uiText("Cancel")}</button>
          <button type="button" className="button primary" disabled={blocked || (readOnly && JSON.stringify(settings) !== JSON.stringify(project.document.export))}
            onClick={() => onExport(settings)}>{uiText("Export files")}</button>
        </div>
      </section>
    </div>
  );
}
