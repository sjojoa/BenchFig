import { useState } from "react";
import { uiText, type UiKey } from "../../i18n/runtime";
import type { CommandText } from "../../editor/commands";
import type { SelectionSnapshot } from "../../editor/FabricEditor";
import type { OpenBioFigureProject, ProjectObject } from "../../domain/project/schema";
import {
  addColorStyle, addLineStyle, addTextStyle, applyStyle, deleteStyle, linkedCount, linkPlotGroupColor, redefineLineStyle, redefineTextStyle,
  setSwatchColor, type StyleChange, type StyleFamily,
} from "../../domain/styles/styles";
import { instanceCount } from "../../domain/project/components";

type Change = (project: OpenBioFigureProject) => { project: OpenBioFigureProject; label: CommandText } | null;

interface StylesPanelProps {
  project: OpenBioFigureProject;
  selection: SelectionSnapshot | null;
  readOnly: boolean;
  /** Applies a document-wide change as one labelled undo step. */
  onChange: (change: Change) => void;
  onInsertInteraction: (kind: "activation" | "inhibition" | "dashed-interaction") => void;
  onInsertComponent: (id: string) => void;
}

const counted = (key: UiKey, change: StyleChange) => ({ project: change.project, label: `${key}|${change.affected}` as CommandText });

function findObject(objects: ProjectObject[], id: string | null): ProjectObject | undefined {
  for (const object of objects) {
    if (object.id === id) return object;
    if (object.kind === "group") { const found = findObject(object.children, id); if (found) return found; }
  }
  return undefined;
}

/**
 * The figure's shared colours, text styles and line styles. Each row shows how many objects use the
 * style before it is changed; a change updates every linked object in one undo step.
 */
export function StylesPanel({ project, selection, readOnly, onChange, onInsertInteraction, onInsertComponent }: StylesPanelProps) {
  const [name, setName] = useState("");
  const [activeComponent, setActiveComponent] = useState(0);
  const [color, setColor] = useState("#087f8c");
  const ids = selection?.members.length ? selection.members.map(member => member.id) : selection?.id ? [selection.id] : [];
  const selected = selection?.count === 1 ? findObject(project.objects, selection.id) : undefined;
  const disabled = readOnly;
  const label = (family: StyleFamily, id: string) => uiText("{{count}} linked", { count: linkedCount(project, family, id) });
  const apply = (family: StyleFamily, id: string, target: "fill" | "stroke" = "fill") =>
    onChange(current => counted("Apply style ({{count}} objects)", applyStyle(current, family, id, ids, target)));
  const remove = (family: StyleFamily, id: string) =>
    onChange(current => counted("Delete style ({{count}} objects)", deleteStyle(current, family, id)));
  const newName = (fallback: UiKey) => name.trim() || uiText(fallback);

  return (
    <section className="left-panel styles-panel" aria-labelledby="styles-heading">
      <h2 id="styles-heading">{uiText("Styles")}</h2>
      <p className="panel-note">{uiText("Linked objects follow a style. Editing an object's colour directly unlinks that colour.")}</p>

      <h3>{uiText("Colors")}</h3>
      <ul className="style-list">
        {project.styles.colors.map(swatch => (
          <li key={swatch.id} className="style-row">
            <input type="color" aria-label={uiText("{{name}} color", { name: swatch.name })} value={/^#[0-9a-f]{6}$/i.test(swatch.color) ? swatch.color : "#000000"} disabled={disabled}
              onChange={event => { const value = event.currentTarget.value; onChange(current => counted("Update color style ({{count}} objects)", setSwatchColor(current, swatch.id, value))); }} />
            <span className="style-name">{swatch.name}</span>
            <span className="style-count">{label("colors", swatch.id)}</span>
            <button type="button" disabled={disabled || !ids.length} onClick={() => apply("colors", swatch.id, "fill")}>{uiText("Fill")}</button>
            <button type="button" disabled={disabled || !ids.length} onClick={() => apply("colors", swatch.id, "stroke")}>{uiText("Stroke")}</button>
            <button type="button" disabled={disabled} onClick={() => remove("colors", swatch.id)} aria-label={uiText("Delete {{name}}", { name: swatch.name })}>{uiText("Delete")}</button>
          </li>
        ))}
      </ul>
      <div className="style-add">
        <input type="text" maxLength={64} value={name} placeholder={uiText("Style name")} aria-label={uiText("Style name")} onChange={event => setName(event.currentTarget.value)} />
        <input type="color" aria-label={uiText("New swatch color")} value={color} onChange={event => setColor(event.currentTarget.value)} />
        <button type="button" disabled={disabled} onClick={() => { onChange(current => ({ project: addColorStyle(current, newName("Color"), color).project, label: "Add style" })); setName(""); }}>
          {uiText("Add swatch")}
        </button>
      </div>

      {selected?.kind === "plot" && (
        <>
          <h3>{uiText("Plot group colors")}</h3>
          <ul className="style-list">
            {[...new Set([...selected.plot.appearance.groupColors.map(entry => entry.level), ...(selected.plot.result?.groups.map(group => group.label) ?? [])])].map(level => {
              const entry = selected.plot.appearance.groupColors.find(item => item.level === level);
              return (
                <li key={level} className="style-row">
                  <span className="style-name">{level}</span>
                  <select aria-label={uiText("{{name}} color", { name: level })} value={entry?.ref ?? ""} disabled={disabled}
                    onChange={event => { const id = event.currentTarget.value || null;
                      onChange(current => counted("Apply style ({{count}} objects)", linkPlotGroupColor(current, selected.id, level, id))); }}>
                    <option value="">{uiText("Not linked")}</option>
                    {project.styles.colors.map(swatch => <option key={swatch.id} value={swatch.id}>{swatch.name}</option>)}
                  </select>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <h3 id="components-heading">{uiText("Components")}</h3>
      {project.components.length ? (
        <ul className="style-list component-list" role="listbox" aria-labelledby="components-heading" tabIndex={0}
          aria-activedescendant={`component-option-${project.components[activeComponent]?.id ?? ""}`}
          onKeyDown={event => {
            const last = project.components.length - 1;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault(); event.stopPropagation();
              setActiveComponent(index => Math.min(last, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1))));
            } else if ((event.key === "Enter" || event.key === " ") && !disabled) {
              event.preventDefault();
              const component = project.components[activeComponent];
              if (component) onInsertComponent(component.id);
            }
          }}>
          {project.components.map((component, index) => (
            <li key={component.id} id={`component-option-${component.id}`} role="option" aria-selected={index === activeComponent}
              className={`style-row${index === activeComponent ? " is-active" : ""}`} onClick={() => setActiveComponent(index)}
              onDoubleClick={() => { if (!disabled) onInsertComponent(component.id); }}>
              <span className="style-name">{component.name}</span>
              <span className="style-count">{uiText("{{count}} instances", { count: instanceCount(project, component.id) })}</span>
            </li>
          ))}
        </ul>
      ) : <p className="panel-note">{uiText("No components yet. Select an object and choose Make component.")}</p>}
      <button type="button" disabled={disabled || !project.components[activeComponent]}
        onClick={() => { const component = project.components[activeComponent]; if (component) onInsertComponent(component.id); }}>{uiText("Insert component")}</button>

      <h3>{uiText("Text styles")}</h3>
      <ul className="style-list">
        {project.styles.text.map(style => (
          <li key={style.id} className="style-row">
            <span className="style-name">{style.name}</span>
            <span className="style-count">{label("text", style.id)}</span>
            <button type="button" disabled={disabled || !ids.length} onClick={() => apply("text", style.id)}>{uiText("Apply")}</button>
            <button type="button" disabled={disabled || selected?.kind !== "text"} onClick={() => {
              if (selected?.kind !== "text") return;
              const values = { fontFamily: selected.fontFamily, fontSize: selected.fontSize, fontWeight: selected.fontWeight, ...(selected.fill ? { fill: selected.fill } : {}) };
              onChange(current => counted("Update text style ({{count}} objects)", redefineTextStyle(current, style.id, values)));
            }}>{uiText("Redefine from selection")}</button>
            <button type="button" disabled={disabled} onClick={() => remove("text", style.id)} aria-label={uiText("Delete {{name}}", { name: style.name })}>{uiText("Delete")}</button>
          </li>
        ))}
      </ul>
      <button type="button" disabled={disabled || selected?.kind !== "text"} onClick={() => {
        if (selected?.kind !== "text") return;
        const values = { fontFamily: selected.fontFamily, fontSize: selected.fontSize, fontWeight: selected.fontWeight, ...(selected.fill ? { fill: selected.fill } : {}) };
        onChange(current => ({ project: addTextStyle(current, newName("Text style"), values).project, label: "Add style" }));
        setName("");
      }}>{uiText("New text style from selection")}</button>

      <h3>{uiText("Line styles")}</h3>
      <ul className="style-list">
        {project.styles.lines.map(style => (
          <li key={style.id} className="style-row">
            <span className="style-name">{style.name}</span>
            <span className="style-count">{label("lines", style.id)}</span>
            {(style.id === "activation" || style.id === "inhibition" || style.id === "dashed-interaction") && (
              <button type="button" disabled={disabled} onClick={() => onInsertInteraction(style.id as "activation" | "inhibition" | "dashed-interaction")}>{uiText("Insert")}</button>
            )}
            <button type="button" disabled={disabled || !ids.length} onClick={() => apply("lines", style.id)}>{uiText("Apply")}</button>
            <button type="button" disabled={disabled || (selected?.kind !== "line" && selected?.kind !== "connector")} onClick={() => {
              if (selected?.kind !== "line" && selected?.kind !== "connector") return;
              const values = { ...(selected.stroke ? { stroke: selected.stroke } : {}), strokeWidth: selected.strokeWidth,
                ...(selected.strokeStyle ? { strokeStyle: selected.strokeStyle } : {}), ...(selected.ends ? { ends: selected.ends } : {}) };
              onChange(current => counted("Update line style ({{count}} objects)", redefineLineStyle(current, style.id, values)));
            }}>{uiText("Redefine from selection")}</button>
            <button type="button" disabled={disabled} onClick={() => remove("lines", style.id)} aria-label={uiText("Delete {{name}}", { name: style.name })}>{uiText("Delete")}</button>
          </li>
        ))}
      </ul>
      <button type="button" disabled={disabled || (selected?.kind !== "line" && selected?.kind !== "connector")} onClick={() => {
        if (selected?.kind !== "line" && selected?.kind !== "connector") return;
        const values = { ...(selected.stroke ? { stroke: selected.stroke } : {}), strokeWidth: selected.strokeWidth,
          ...(selected.strokeStyle ? { strokeStyle: selected.strokeStyle } : {}), ...(selected.ends ? { ends: selected.ends } : {}) };
        onChange(current => ({ project: addLineStyle(current, newName("Line style"), values).project, label: "Add style" }));
        setName("");
      }}>{uiText("New line style from selection")}</button>
    </section>
  );
}
