import { translateText, uiText } from "../../i18n/runtime";
import { GelControls } from "./GelControls";
import {
  Atom,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowLeftRight,
  GripVertical,
  Link2,
  MousePointer2,
  PenTool,
} from "lucide-react";
import { useContext, useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { FormField } from "../../components/ui/FormField";
import { DisplayUnitContext, NumberField } from "../../components/ui/NumberField";
import { isAdjustableShape } from "../../domain/shapes/registry";
import { REFERENCE_POINTS, type ReferencePoint } from "../../domain/preferences/preferences";
import type { AlignMode, AlignTarget, DistributeMode } from "../../domain/geometry/layout";
import type { CommandSurface } from "../../editor/commands";
import type { LayerSnapshot, SelectionSnapshot } from "../../editor/FabricEditor";
import type { UiKey } from "../../i18n/runtime";
import { useUndoGroup } from "./undoGroup";

interface PropertyInspectorProps {
  selection: SelectionSnapshot | null;
  layers: LayerSnapshot[];
  commands: CommandSurface;
  referencePoint: ReferencePoint;
  onReferencePointChange: (point: ReferencePoint) => void;
  constrainProportions: boolean;
  onConstrainProportionsChange: (linked: boolean) => void;
  /** The figure's palette colours, for linking an instance tint. */
  swatches: { id: string; name: string; color: string }[];
}

const POINT_LABELS: Record<ReferencePoint, UiKey> = {
  tl: "Top left", t: "Top", tr: "Top right", l: "Left", c: "Center", r: "Right", bl: "Bottom left", b: "Bottom", br: "Bottom right",
};
// Dash patterns in units of the line weight's pixels; only the shaft of a line is dashed.
const DASHES = { solid: [], dashed: [6, 4], dotted: [1, 3], long: [12, 6] } as const satisfies Record<string, readonly number[]>;
const END_LABELS: Record<"none" | "arrow" | "open-arrow" | "bar" | "circle" | "diamond", UiKey> = {
  none: "None", arrow: "Arrow", "open-arrow": "Open arrow", bar: "Bar", circle: "Circle", diamond: "Diamond",
};
type Tint = { color: string; ref?: string };

/**
 * An instance's tint: a literal colour (applied when the picker closes, so one pick is one undo step),
 * a link to a palette colour (which then follows that colour), or none. Choosing Not linked keeps the
 * colour shown as a literal.
 */
function TintControls({ tint, swatches, disabled, onSet }: { tint: Tint | null; swatches: { id: string; name: string; color: string }[];
  disabled: boolean; onSet: (tint: Tint | null) => void }) {
  const changed = useRef(false), picker = useRef<HTMLInputElement>(null);
  const literal = tint && /^#[0-9a-f]{6}$/i.test(tint.color) ? tint.color : "#087f8c";
  const commit = (value: string) => {
    if (!changed.current) return;
    changed.current = false;
    if (!tint || tint.ref !== undefined || tint.color.toLowerCase() !== value.toLowerCase()) onSet({ color: value });
  };
  // The native change event fires once when the picker closes; React's onChange fires on every scrub.
  useEffect(() => {
    const element = picker.current;
    if (!element) return;
    const closed = () => commit(element.value);
    element.addEventListener("change", closed);
    return () => element.removeEventListener("change", closed);
  });
  return (
    <fieldset className="tint-fields" disabled={disabled}>
      <legend>{uiText("Tint")}</legend>
      <input ref={picker} type="color" aria-label={uiText("Tint color")} key={literal} defaultValue={literal}
        onChange={() => { changed.current = true; }}
        onBlur={event => commit(event.currentTarget.value)} />
      <select aria-label={uiText("Palette color")} value={tint?.ref ?? ""} onChange={event => {
        const swatch = swatches.find(item => item.id === event.currentTarget.value);
        onSet(swatch ? { color: swatch.color, ref: swatch.id } : tint ? { color: tint.color } : null);
      }}>
        <option value="">{uiText("Not linked")}</option>
        {swatches.map(swatch => <option key={swatch.id} value={swatch.id}>{swatch.name}</option>)}
      </select>
      <button type="button" className="button" disabled={!tint} onClick={() => onSet(null)}>{uiText("Clear tint")}</button>
    </fieldset>
  );
}

const ALIGN_BUTTONS: [AlignMode, UiKey, typeof AlignStartVertical][] = [
  ["left", "Align left", AlignStartVertical], ["center", "Align horizontal center", AlignCenterVertical],
  ["right", "Align right", AlignEndVertical], ["top", "Align top", AlignStartHorizontal],
  ["middle", "Align vertical center", AlignCenterHorizontal], ["bottom", "Align bottom", AlignEndHorizontal],
];

export function PropertyInspector({
  selection,
  layers,
  commands,
  referencePoint,
  onReferencePointChange,
  constrainProportions,
  onConstrainProportionsChange,
  swatches,
}: PropertyInspectorProps) {
  const group = useUndoGroup();
  const displayUnit = useContext(DisplayUnitContext);
  const [alignTo, setAlignTo] = useState<AlignTarget>("selection");
  const [bounds, setBounds] = useState<"visual" | "geometric">("visual");
  const [spacing, setSpacing] = useState<DistributeMode>("centers");
  const [gap, setGap] = useState(0);
  const pointHint = useId();
  if (!selection)
    return (
      <div className="empty-state compact">
        <span className="empty-state-icon">
          <MousePointer2 />
        </span>
        <strong>{uiText("Nothing selected")}</strong>
        <p>{uiText("Select an object on the canvas to edit its position and style.")}</p>
        <small>{uiText("Shift-click to select multiple objects.")}</small>
      </div>
    );

  const onUpdate = (values: Partial<SelectionSnapshot>) => commands.run("command-update-selection", values);
  const numeric =
    (field: keyof SelectionSnapshot) =>
    (event: ChangeEvent<HTMLInputElement>) =>
      onUpdate({ [field]: event.currentTarget.valueAsNumber });
  const mixed = (field: string) => selection.mixed.includes(field);
  const pinned = selection.kind === "connector" && Boolean(selection.connectorStart || selection.connectorEnd);
  // Plot and group sizes apply on Enter or blur rather than on every keystroke.
  const deferred = selection.kind === 'plot' || selection.kind === 'group';
  const multiple = selection.count > 1;
  const pointKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = REFERENCE_POINTS.indexOf(referencePoint);
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[event.key];
    if (move === undefined) return;
    // The arrows choose a point; they do not also reach the shortcut that nudges the selection.
    event.preventDefault();
    event.stopPropagation();
    const next = REFERENCE_POINTS[Math.min(8, Math.max(0, index + move))]!;
    // React clears currentTarget once the handler returns; the group is kept for the next frame.
    const points = event.currentTarget;
    onReferencePointChange(next);
    window.requestAnimationFrame(() => points.querySelector<HTMLElement>(`[data-point="${next}"]`)?.focus());
  };
  const alignParams = (mode: AlignMode) => ({ mode, to: alignTo, bounds });
  const distributeParams = (axis: "horizontal" | "vertical") => spacing === "gap" ? { axis, mode: spacing, gap } : { axis, mode: spacing };
  const mixedLabel = uiText("Mixed");

  return (
    <div className="inspector-content">
      <section className="inspector-section">
        <div className="section-title">
          <h3>{uiText("Selection")}</h3>
          <span aria-live="polite">{multiple ? translateText("objectCount", undefined, {count: selection.count}) : selection.kind}</span>
        </div>
        <FormField label={uiText("Layer name")}>
          <input
            value={selection.name}
            {...group("Rename")}
            onChange={(event) => onUpdate({ name: event.currentTarget.value })}
          />
        </FormField>
        {selection.kind === "svg" && selection.count === 1 && selection.structure && <>
          <button type="button" className="button primary edit-artwork-entry" disabled={selection.locked} onClick={() => commands.run("command-structure")}>
            <Atom size={16} />{uiText("Edit structure")}</button>
          <p className="artwork-hint">{uiText("Turn it, change its style or colour its parts. It scales only as a whole, so its parts keep their true sizes.")}</p>
        </>}
        {selection.kind === "svg" && selection.count === 1 && !selection.structure && <>
          <button type="button" className="button primary edit-artwork-entry" disabled={selection.locked} onClick={() => commands.run("command-edit-artwork")}>
            <PenTool size={16} />{uiText("Edit artwork")}</button>
          <p className="artwork-hint">{uiText("Edit individual parts, colors and geometry. You can also double-click the artwork.")}</p>
          {!!selection.colorFamilies?.length && <fieldset className="color-families">
            <legend>{uiText("Part colours")}</legend>
            {selection.colorFamilies.map(family => <label key={family.id} className="color-family">
              {/* The native change event fires once, when the picker closes; React's onChange would fire on every drag step. */}
              <input type="color" key={family.current} defaultValue={family.current} disabled={selection.locked} aria-label={`${uiText("Part colours")}: ${family.label}`}
                ref={element => { if (element) element.onchange = () => { if (element.value !== family.current) commands.run("command-set-color-family", { family: family.id, color: element.value }); }; }} />
              <span>{family.label}</span><code>{family.current}</code>
            </label>)}
            <p className="artwork-hint">{uiText("Each colour family keeps its lighter and darker shades.")}</p>
            {selection.colorFamilies.some(family => family.current !== family.base) && <button type="button" className="button" disabled={selection.locked}
              onClick={() => selection.colorFamilies!.forEach(family => family.current !== family.base && commands.run("command-set-color-family", { family: family.id, color: null }))}>{uiText("Reset colours")}</button>}
          </fieldset>}
        </>}
        {selection.count === 1 && selection.generator && <GelControls spec={selection.generator} disabled={selection.locked}
          onChange={spec => commands.run("command-set-gel", { spec })} />}
        {selection.kind === "image" && selection.count === 1 && <button
          type="button" className="button primary edit-artwork-entry" onClick={() => commands.run("command-replace-image")}>{uiText("Replace image")}</button>}
        {selection.kind === "component" && selection.count === 1 && (
          <div className="component-summary">
            <p>{uiText("Instance of {{name}} · {{count}} instances", { name: selection.componentName ?? "", count: selection.instances ?? 1 })}</p>
            <button type="button" className="button" onClick={() => commands.run("command-enter-group")}>{uiText("Edit component")}</button>
            <button type="button" className="button" onClick={() => commands.run("command-detach-instance")}>{uiText("Detach instance")}</button>
            <TintControls tint={selection.tint ?? null} swatches={swatches} disabled={selection.locked}
              onSet={tint => commands.run("command-set-tint", { tint })} />
          </div>
        )}
        {selection.kind === "repeat" && selection.count === 1 && selection.repeat && (() => {
          const arrangement = selection.repeat;
          const set = (change: Partial<typeof arrangement>) => commands.run("command-set-repeat", { ...arrangement, ...change } as Record<string, unknown>);
          return (
            <div className="repeat-fields input-grid">
              {arrangement.kind === "path" ? <>
                <NumberField label={uiText("Spacing")} value={arrangement.spacing} min={1} historyLabel="Change repeat" onChange={spacing => set({ spacing })} />
                <label className="repeat-closed"><input type="checkbox" checked={arrangement.closed} onChange={event => set({ closed: event.target.checked })} />{uiText("Closed path")}</label>
                <label className="repeat-closed" title={uiText("Bend the drawing through its points instead of joining them with straight lines")}><input type="checkbox" checked={!!arrangement.smooth}
                  onChange={event => commands.run("command-path-smooth", { smooth: event.target.checked })} />{uiText("Smooth curve")}</label>
                <button type="button" className={selection.editingPoints ? "button primary" : "button"} aria-pressed={!!selection.editingPoints}
                  title={uiText("Drag a bend point to reshape the selected brush drawing; click its curve to add a point; Delete removes the selected point")}
                  onClick={() => commands.run("command-edit-path-points")}>{uiText(selection.editingPoints ? "Done editing points" : "Edit points")}</button>
                <button type="button" className="button" disabled={arrangement.closed} title={uiText("Draw from either end of the selected brush drawing to lengthen it")}
                  onClick={() => commands.run("command-extend-path")}>{uiText("Extend")}</button>
                <button type="button" className="button" title={uiText("Drag over the selected brush drawing to remove parts of it")}
                  onClick={() => commands.run("command-erase-path")}>{uiText("Erase parts")}</button>
              </> : arrangement.kind === "grid" ? <>
                <NumberField label={uiText("Rows")} value={arrangement.rows} length={false} integer min={1} max={32} historyLabel="Change repeat" onChange={rows => set({ rows })} />
                <NumberField label={uiText("Columns")} value={arrangement.columns} length={false} integer min={1} max={32} historyLabel="Change repeat" onChange={columns => set({ columns })} />
              </> : <NumberField label={uiText("Copies")} value={arrangement.count} length={false} integer min={1} max={200} historyLabel="Change repeat" onChange={count => set({ count })} />}
              {arrangement.kind === "path" ? null : arrangement.kind === "radial" ? <>
                <NumberField label={uiText("Radius")} value={arrangement.radius} min={0} historyLabel="Change repeat" onChange={radius => set({ radius })} />
                <NumberField label={uiText("Start angle")} value={arrangement.startAngle} length={false} historyLabel="Change repeat" onChange={startAngle => set({ startAngle })} />
                <NumberField label={uiText("End angle")} value={arrangement.endAngle} length={false} historyLabel="Change repeat" onChange={endAngle => set({ endAngle })} />
              </> : <>
                <NumberField label={uiText("Spacing X")} value={arrangement.spacingX} historyLabel="Change repeat" onChange={spacingX => set({ spacingX })} />
                <NumberField label={uiText("Spacing Y")} value={arrangement.spacingY} historyLabel="Change repeat" onChange={spacingY => set({ spacingY })} />
              </>}
              <button type="button" className="button" onClick={() => commands.run("command-enter-group")}>{uiText("Edit source")}</button>
              <button type="button" className="button" onClick={() => commands.run("command-expand-repeat")}>{uiText("Split into separate objects")}</button>
            </div>
          );
        })()}
      </section>
      <section className="inspector-section">
        <div className="section-title">
          <h3>{uiText("Position")}</h3>
          <span>{displayUnit}</span>
        </div>
        <div className="transform-row">
          <div className="reference-point" role="radiogroup" aria-label={uiText("Reference point")} aria-describedby={pointHint} onKeyDown={pointKeys}>
            {REFERENCE_POINTS.map(point => (
              <button key={point} type="button" role="radio" data-point={point} aria-checked={point === referencePoint}
                aria-label={uiText(POINT_LABELS[point])} title={uiText(POINT_LABELS[point])} tabIndex={point === referencePoint ? 0 : -1}
                onClick={() => onReferencePointChange(point)} />
            ))}
          </div>
          <button type="button" className={`icon-button link-toggle${constrainProportions ? " is-active" : ""}`}
            aria-pressed={constrainProportions} aria-label={uiText("Link width and height")} title={uiText("Link width and height")}
            onClick={() => onConstrainProportionsChange(!constrainProportions)}><Link2 /></button>
        </div>
        <p className="reference-point-hint" id={pointHint}>
          {uiText("X and Y give the position of the chosen point of the selection's box, and W and H keep that point in place. Choosing a point moves nothing.")}
        </p>
        <div className="input-grid">
          {/* Members that differ show as mixed; a typed value moves or scales the whole selection. */}
          <NumberField label="X" value={mixed("x") ? null : selection.x} disabled={pinned} historyLabel="Move" onChange={x => onUpdate({ x })} />
          <NumberField label="Y" value={mixed("y") ? null : selection.y} disabled={pinned} historyLabel="Move" onChange={y => onUpdate({ y })} />
          <NumberField label={uiText("W")} value={mixed("width") ? null : selection.width} min={0.01} disabled={pinned} deferred={deferred}
            historyLabel="Resize" onChange={width => onUpdate({ width })} />
          <NumberField label={uiText("H")} value={mixed("height") ? null : selection.height} min={0.01} disabled={pinned} deferred={deferred}
            historyLabel="Resize" onChange={height => onUpdate({ height })} />
          <NumberField label={uiText("Rotation")} value={mixed("angle") ? null : selection.angle} length={false} disabled={pinned}
            historyLabel="Rotate" onChange={angle => onUpdate({ angle })} />
        </div>
      </section>
      {selection.kind === "connector" && selection.count === 1 && <section className="inspector-section">
        <div className="section-title"><h3>{uiText("Connector")}</h3></div>
        {(["connectorStart", "connectorEnd"] as const).map((field, index) => {
          const attachment = selection[field];
          return <div key={field}>
            <FormField label={index === 0 ? uiText("Start object") : uiText("End object")}>
              <select value={attachment?.objectId ?? ""} onChange={event => onUpdate({[field]: event.currentTarget.value
                ? {objectId: event.currentTarget.value, site: attachment?.site ?? (index === 0 ? "right" : "left")} : null})}>
                <option value="">{uiText("Free endpoint")}</option>
                {layers.filter(layer => layer.id !== selection.id && layer.kind !== "connector").map(layer =>
                  <option key={layer.id} value={layer.id}>{layer.name}</option>)}
              </select>
            </FormField>
            {attachment && <FormField label={index === 0 ? uiText("Start side") : uiText("End side")}>
              <select value={attachment.site} onChange={event => onUpdate({[field]: {...attachment,
                site: event.currentTarget.value as typeof attachment.site}})}>
                {(["center", "top", "right", "bottom", "left"] as const).map(site =>
                  <option key={site} value={site}>{site}</option>)}
              </select>
            </FormField>}
          </div>;
        })}
        <FormField label={uiText("Route")}>
          <select value={selection.connectorRouting ?? "straight"} onChange={event => onUpdate({
            connectorRouting: event.currentTarget.value as SelectionSnapshot["connectorRouting"]})}>
            <option value="straight">{uiText("Straight")}</option><option value="elbow">{uiText("Elbow")}</option><option value="curved">{uiText("Curved")}</option>
          </select>
        </FormField>
      </section>}
      <section className="inspector-section">
        <div className="section-title">
          <h3>{uiText("Style")}</h3>
        </div>
        {selection.kind === "image" && selection.count === 1 && <>
          <p className="artwork-hint">{uiText("Crop the original local image without changing its saved pixels. Source:")}{selection.imageWidth} × {selection.imageHeight}{uiText("px.")}</p>
          <div className="input-grid">
            {(["cropX", "cropY", "cropWidth", "cropHeight"] as const).map((field, index) =>
              <NumberField key={field} label={["Crop X", "Crop Y", "Crop W", "Crop H"][index]!} integer length={false}
                min={index < 2 ? 0 : 1} max={(index % 2 ? selection.imageHeight : selection.imageWidth) ?? 1_000_000}
                value={selection[field] ?? 0} historyLabel="Crop image" onChange={next => onUpdate({ [field]: next })} />)}
          </div>
          <button type="button" className="button" onClick={() => commands.run("command-reset-crop")}>{uiText("Reset crop")}</button>
          <div className="toolbar-group">
            <button type="button" className="button" aria-pressed={selection.flipX} onClick={() => commands.run("command-flip", {axis: "x"})}>{uiText("Flip horizontal")}</button>
            <button type="button" className="button" aria-pressed={selection.flipY} onClick={() => commands.run("command-flip", {axis: "y"})}>{uiText("Flip vertical")}</button>
          </div>
        </>}
        {selection.kind === "shape" && selection.count === 1 && <>
          <FormField label={uiText("Shape text")}>
            <input value={selection.label ?? ""} maxLength={10_000} {...group("Edit text")}
              onChange={event => onUpdate({label: event.currentTarget.value})} />
          </FormField>
          {selection.shapeId && isAdjustableShape(selection.shapeId) && <FormField label={uiText("Adjust shape · {{percent}}%", {percent: Math.round((selection.adjustment ?? 0.4) * 100)})}>
            <input type="range" min="0.15" max="0.85" step="0.01"
              value={selection.adjustment ?? 0.4}
              {...group("Change style")}
              onChange={numeric("adjustment")} />
          </FormField>}
        </>}
        {selection.kind !== "image" && <div className="color-grid">
          {(["fill", "stroke"] as const).map(field => (
            <div key={field} className={mixed(field) ? "mixed-field is-mixed" : "mixed-field"}>
              <FormField label={field === "fill" ? uiText("Fill") : uiText("Stroke")}>
                <input
                  type="color"
                  value={selection[field] ?? (field === "fill" ? "#ffffff" : "#263238")}
                  aria-description={mixed(field) ? mixedLabel : undefined}
                  {...group("Change style")}
                  onChange={(event) => {
                    // The editor publishes an edit after its preparation, so React restores the shown
                    // colour in between and the input's closing change event repeats it: an unchanged
                    // colour is no edit and must not replace the one just chosen.
                    const value = event.currentTarget.value;
                    if (!mixed(field) && value.toLowerCase() === (selection[field] ?? "").toLowerCase()) return;
                    onUpdate({ [field]: value });
                  }}
                />
              </FormField>
            </div>
          ))}
        </div>}
        <FormField label={mixed("opacity") ? `${uiText("Opacity · {{percent}}%", {percent: Math.round(selection.opacity * 100)})} · ${mixedLabel}`
          : uiText("Opacity · {{percent}}%", {percent: Math.round(selection.opacity * 100)})}>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={selection.opacity}
            {...group("Change opacity")}
            onChange={numeric("opacity")}
          />
        </FormField>
        {selection.kind !== "image" && <NumberField label={uiText("Stroke width")} min={0} max={40}
          value={mixed("strokeWidth") ? null : selection.strokeWidth} historyLabel="Change style" onChange={strokeWidth => onUpdate({ strokeWidth })} />}
        {(selection.kind === "line" || selection.kind === "connector" || selection.kind === "rect" || selection.kind === "ellipse") && (() => {
          const style = selection.strokeStyle ?? { cap: "butt", join: "miter", dash: [], dashOffset: 0 } as const;
          const dash = mixed("strokeStyle") ? "" : (Object.entries(DASHES).find(([, value]) => value.join(" ") === style.dash.join(" "))?.[0] ?? "custom");
          const setStyle = (next: Partial<NonNullable<SelectionSnapshot["strokeStyle"]>>) => onUpdate({ strokeStyle: { ...style, dash: [...style.dash], ...next } });
          const ends = selection.ends ?? { start: "none", end: "none", scale: 1 } as const;
          const endOptions = (["none", "arrow", "open-arrow", "bar", "circle", "diamond"] as const).map(kind =>
            <option key={kind} value={kind}>{uiText(END_LABELS[kind])}</option>);
          return (
            <div className="line-style-fields">
              <FormField label={uiText("Dash")}>
                <select value={dash} onChange={event => { const value = event.currentTarget.value as keyof typeof DASHES; if (DASHES[value]) setStyle({ dash: [...DASHES[value]], ...(value === "dotted" ? { cap: "round" } : {}) }); }}>
                  {mixed("strokeStyle") && <option value="">{mixedLabel}</option>}
                  <option value="solid">{uiText("Solid")}</option><option value="dashed">{uiText("Dashed")}</option>
                  <option value="dotted">{uiText("Dotted")}</option><option value="long">{uiText("Long dash")}</option>
                  {dash === "custom" && <option value="custom">{uiText("Custom")}</option>}
                </select>
              </FormField>
              <FormField label={uiText("Line cap")}>
                <select value={mixed("strokeStyle") ? "" : style.cap} onChange={event => setStyle({ cap: event.currentTarget.value as "butt" | "round" | "square" })}>
                  {mixed("strokeStyle") && <option value="">{mixedLabel}</option>}
                  <option value="butt">{uiText("Flat")}</option><option value="round">{uiText("Round")}</option><option value="square">{uiText("Square")}</option>
                </select>
              </FormField>
              <FormField label={uiText("Line join")}>
                <select value={mixed("strokeStyle") ? "" : style.join} onChange={event => setStyle({ join: event.currentTarget.value as "miter" | "round" | "bevel" })}>
                  {mixed("strokeStyle") && <option value="">{mixedLabel}</option>}
                  <option value="miter">{uiText("Miter")}</option><option value="round">{uiText("Round")}</option><option value="bevel">{uiText("Bevel")}</option>
                </select>
              </FormField>
              {(selection.kind === "line" || selection.kind === "connector") && (
                <>
                  <FormField label={uiText("Start")}>
                    <select value={mixed("ends") ? "" : ends.start} onChange={event => onUpdate({ ends: { ...ends, start: event.currentTarget.value as typeof ends.start } })}>
                      {mixed("ends") && <option value="">{mixedLabel}</option>}{endOptions}
                    </select>
                  </FormField>
                  <FormField label={uiText("End")}>
                    <select value={mixed("ends") ? "" : ends.end} onChange={event => onUpdate({ ends: { ...ends, end: event.currentTarget.value as typeof ends.end } })}>
                      {mixed("ends") && <option value="">{mixedLabel}</option>}{endOptions}
                    </select>
                  </FormField>
                  <button type="button" className="button" onClick={() => onUpdate({ swapEnds: true })}>{uiText("Swap ends")}</button>
                  <NumberField label={uiText("End size")} length={false} min={0.25} max={4}
                    value={mixed("ends") ? null : ends.scale} historyLabel="Change style" onChange={scale => onUpdate({ ends: { ...ends, scale } })} />
                </>
              )}
              {selection.kind === "rect" && <NumberField label={uiText("Corner radius")} min={0} max={10_000}
                value={mixed("cornerRadius") ? null : selection.cornerRadius ?? 0} historyLabel="Change style" onChange={cornerRadius => onUpdate({ cornerRadius })} />}
              {!multiple && (selection.fillRef || selection.strokeRef || selection.lineStyleRef || selection.textStyleRef) &&
                <p className="field-note">{uiText("Linked to a shared style. Editing a colour here unlinks it.")}</p>}
            </div>
          );
        })()}
        {selection.kind === "text" && (
          <>
            <FormField label={uiText("Font")}>
              <select
                value={mixed("fontFamily") ? "" : selection.fontFamily}
                onChange={(event) =>
                  onUpdate({ fontFamily: event.currentTarget.value })
                }
              >
                {mixed("fontFamily") && <option value="" disabled>{mixedLabel}</option>}
                <option value="IBM Plex Sans">{uiText("IBM Plex Sans")}</option>
                <option value="STIX Two Text">{uiText("STIX Two Text")}</option>
                <option value="IBM Plex Mono">{uiText("IBM Plex Mono")}</option>
              </select>
            </FormField>
            <NumberField label={uiText("Font size")} min={6} max={240}
              value={mixed("fontSize") ? null : selection.fontSize ?? null} historyLabel="Change style" onChange={fontSize => onUpdate({ fontSize })} />
            <FormField label={uiText("Text alignment")}>
              <select
                value={mixed("textAlign") ? "" : selection.textAlign}
                onChange={(event) =>
                  onUpdate({
                    textAlign: event.currentTarget
                      .value as SelectionSnapshot["textAlign"],
                  })
                }
              >
                {mixed("textAlign") && <option value="" disabled>{mixedLabel}</option>}
                <option value="left">{uiText("Left")}</option>
                <option value="center">{uiText("Center")}</option>
                <option value="right">{uiText("Right")}</option>
                <option value="justify">{uiText("Justify")}</option>
              </select>
            </FormField>
          </>
        )}
      </section>
      <section className="inspector-section">
        <div className="section-title">
          <h3>{uiText("Align & distribute")}</h3>
        </div>
        <div className="input-grid">
          <FormField label={uiText("Align to")}>
            <select value={alignTo} onChange={event => setAlignTo(event.currentTarget.value as AlignTarget)}>
              <option value="selection">{uiText("Selection")}</option>
              <option value="page">{uiText("Page")}</option>
              <option value="key">{uiText("Key object")}</option>
            </select>
          </FormField>
          <FormField label={uiText("Bounds")}>
            <select value={bounds} onChange={event => setBounds(event.currentTarget.value as "visual" | "geometric")}>
              <option value="visual">{uiText("Visual bounds")}</option>
              <option value="geometric">{uiText("Geometric bounds")}</option>
            </select>
          </FormField>
        </div>
        {multiple && <FormField label={uiText("Key object")}>
          <select value={selection.keyObjectId ?? ""} onChange={event => commands.run("command-set-key-object", { id: event.currentTarget.value || null })}>
            <option value="">{uiText("None")}</option>
            {selection.members.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select>
        </FormField>}
        <div className="icon-grid six">
          {ALIGN_BUTTONS.map(([mode, label, Icon]) => {
            const reason = commands.reason("command-align", alignParams(mode));
            return <button key={mode} type="button" className="icon-button" aria-label={uiText(label)} title={reason ?? uiText(label)}
              aria-description={reason ?? undefined} disabled={reason !== null} onClick={() => commands.run("command-align", alignParams(mode))}><Icon /></button>;
          })}
          {([["horizontal", "Distribute horizontally", ArrowLeftRight], ["vertical", "Distribute vertically", GripVertical]] as const).map(([axis, label, Icon]) => {
            const reason = commands.reason("command-distribute", distributeParams(axis));
            return <button key={axis} type="button" className="icon-button" aria-label={uiText(label)} title={reason ?? uiText(label)}
              aria-description={reason ?? undefined} disabled={reason !== null} onClick={() => commands.run("command-distribute", distributeParams(axis))}><Icon /></button>;
          })}
        </div>
        <div className="input-grid">
          <FormField label={uiText("Spacing")}>
            <select value={spacing} onChange={event => setSpacing(event.currentTarget.value as DistributeMode)}>
              <option value="centers">{uiText("Equal centers")}</option>
              <option value="edges">{uiText("Equal gaps")}</option>
              <option value="gap">{uiText("Fixed gap")}</option>
            </select>
          </FormField>
          {spacing === "gap" && <NumberField label={uiText("Gap")} value={gap} min={0} max={100_000} historyLabel="Distribute"
            onChange={setGap} />}
        </div>
      </section>
    </div>
  );
}
