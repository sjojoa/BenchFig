import { uiText, translateText } from "../i18n/runtime";
import { useState } from "react";
import { Shapes } from "lucide-react";
import { SHAPE_DEFINITIONS, shapeGeometry, type ShapeId } from "../domain/shapes/registry";

const CATEGORIES = ["Basic", "Block arrows", "Flowchart", "Callouts"] as const;

export function ShapeGallery({ onInsert }: { onInsert: (id: ShapeId) => void }) {
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLocaleLowerCase("en");
  return (
    <details className="shape-gallery">
      <summary className="toolbar-tool" aria-label={uiText("Insert shapes")} title={uiText("Insert shapes")}>
        <Shapes aria-hidden="true" /><span>{uiText("Shapes")}</span>
      </summary>
      <div className="shape-gallery-panel" onKeyDown={event => {
        if (event.key === "Escape") {
          event.stopPropagation();
          (event.currentTarget.parentElement as HTMLDetailsElement).open = false;
          (event.currentTarget.parentElement?.querySelector("summary") as HTMLElement)?.focus();
        }
      }}>
        <label className="shape-gallery-search">
          <span className="visually-hidden">{uiText("Search shapes")}</span>
          <input type="search" placeholder={uiText("Search shapes")} value={query} onChange={event => setQuery(event.currentTarget.value)} />
        </label>
        <div className="shape-gallery-scroll">
          {CATEGORIES.map(category => {
            const matches = SHAPE_DEFINITIONS.filter(shape => shape.category === category &&
              (!normalized || `${shape.name} ${translateText(shape.name)} ${shape.id} ${translateText(category)}`.toLocaleLowerCase("en").includes(normalized)));
            if (!matches.length) return null;
            return <section key={category} aria-label={translateText(category)}>
              <h3>{translateText(category)}</h3>
              <div className="shape-gallery-grid">
                {matches.map(shape => <button
                  type="button"
                  key={shape.id}
                  title={translateText(shape.name)}
                  aria-label={uiText("Insert {{shape}}", {shape: translateText(shape.name)})}
                  onClick={event => {
                    onInsert(shape.id);
                    (event.currentTarget.closest("details") as HTMLDetailsElement).open = false;
                  }}
                >
                  <svg viewBox={`-8 -8 ${shape.width + 16} ${shape.height + 16}`} aria-hidden="true">
                    {shapeGeometry(shape.id, 0.4, shape.width, shape.height).paths.map((path, index) =>
                      <path key={index} d={path.d} fill={path.fill ? "var(--shape-preview-fill)" : "none"}
                        stroke={path.stroke ? "currentColor" : "none"} strokeWidth="1.4"
                        vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />)}
                  </svg>
                  <span>{translateText(shape.name)}</span>
                </button>)}
              </div>
            </section>;
          })}
          {!SHAPE_DEFINITIONS.some(shape => `${shape.name} ${translateText(shape.name)} ${shape.id} ${translateText(shape.category)}`.toLocaleLowerCase("en").includes(normalized)) && <p>{uiText("No matching shapes")}</p>}
        </div>
      </div>
    </details>
  );
}
