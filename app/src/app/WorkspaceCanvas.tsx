import { uiText } from "../i18n/runtime";
import { product } from "../product";
import { ZoomIn, ZoomOut } from "lucide-react";
import { useState } from "react";
import type {
  CSSProperties,
  DragEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  RefObject,
} from "react";
import { IconButton } from "../components/ui/IconButton";
import type { OpenBioFigureProject } from "../domain/project/schema";
import type { ProofView } from "../domain/preferences/preferences";

// Colour-vision simulation (Machado, Oliveira and Fernandes 2009, severity 1.0), applied in linear RGB
// to the on-screen canvas only. It is a presentation filter: exports never pass through it.
const PROOF_MATRICES: Record<Exclude<ProofView, "none">, string> = {
  protanopia: "0.152286 1.052583 -0.204868 0 0  0.114503 0.786281 0.099216 0 0  -0.003882 -0.048116 1.051998 0 0  0 0 0 1 0",
  deuteranopia: "0.367322 0.860646 -0.227968 0 0  0.280085 0.672501 0.047413 0 0  -0.011820 0.042940 0.968881 0 0  0 0 0 1 0",
  tritanopia: "1.255528 -0.076749 -0.178779 0 0  -0.078411 0.930809 0.147602 0 0  0.004733 0.691367 0.303900 0 0  0 0 0 1 0",
};

const UNIT_PX: Record<OpenBioFigureProject["document"]["displayUnit"], number> = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72 };
const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
const newGuideId = () => "guide-" + (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^a-z0-9-]/gi, "").toLowerCase().slice(0, 40);
type GuideList = OpenBioFigureProject["guides"];

/**
 * Rulers in the figure's display unit, scaled with the zoom, and the figure's guides. Dragging from a
 * ruler adds a guide; a guide moves by dragging or with the arrow keys (Shift for ten pixels) and is
 * removed with Delete or by dragging it off the page. Guides are an on-screen aid and never exported.
 */
function RulersAndGuides({ project, zoom, rulers, readOnly, onGuidesChange }: {
  project: OpenBioFigureProject; zoom: number; rulers: boolean; readOnly: boolean;
  onGuidesChange: (guides: GuideList, label: "Add guide" | "Move guide" | "Delete guide") => void;
}) {
  const [drag, setDrag] = useState<{ id: string; axis: "x" | "y"; position: number; created: boolean } | null>(null);
  const { width, height, displayUnit } = project.document;
  const locked = project.settings.guidesLocked || readOnly;
  const unit = UNIT_PX[displayUnit];
  const step = STEPS.find(value => value * unit * zoom >= 48) ?? 1000;
  const ticks = (length: number) => Array.from({ length: Math.floor(length / (step * unit)) + 1 }, (_, index) => index * step);
  const format = (px: number) => `${Math.round(px / unit * 100) / 100} ${displayUnit}`;
  const positionOf = (event: ReactPointerEvent<HTMLElement>, axis: "x" | "y") => {
    const shell = (event.currentTarget.closest(".canvas-scale-shell") as HTMLElement).getBoundingClientRect();
    return Math.round((axis === "x" ? event.clientX - shell.left : event.clientY - shell.top) / zoom * 100) / 100;
  };
  const finish = (guide: { id: string; axis: "x" | "y"; position: number; created: boolean }) => {
    const limit = guide.axis === "x" ? width : height;
    const others = project.guides.filter(item => item.id !== guide.id);
    if (guide.position < 0 || guide.position > limit) { if (!guide.created) onGuidesChange(others, "Delete guide"); return; }
    onGuidesChange([...others, { id: guide.id, axis: guide.axis, position: guide.position }], guide.created ? "Add guide" : "Move guide");
  };
  const begin = (event: ReactPointerEvent<HTMLElement>, guide: { id: string; axis: "x" | "y"; created: boolean }) => {
    if (locked || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ ...guide, position: positionOf(event, guide.axis) });
  };
  const handlers = (axis: "x" | "y") => ({
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => { if (drag?.axis === axis) setDrag({ ...drag, position: positionOf(event, axis) }); },
    onPointerUp: () => { if (drag?.axis === axis) { finish(drag); setDrag(null); } },
    onPointerCancel: () => setDrag(null),
  });
  const shown = drag ? [...project.guides.filter(guide => guide.id !== drag.id), drag] : project.guides;
  return (
    <>
      {rulers && (["x", "y"] as const).map(axis => (
        <button key={axis} type="button" className={`ruler is-${axis}`} disabled={locked}
          aria-label={uiText(axis === "x" ? "Horizontal ruler. Drag down or press Enter to add a vertical guide" : "Vertical ruler. Drag right or press Enter to add a horizontal guide")}
          onPointerDown={event => begin(event, { id: newGuideId(), axis, created: true })} {...handlers(axis)}
          onKeyDown={event => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            finish({ id: newGuideId(), axis, position: Math.round((axis === "x" ? width : height) / 2), created: true });
          }}>
          {ticks(axis === "x" ? width : height).map(value => (
            <span key={value} className="ruler-tick" style={axis === "x" ? { left: value * unit * zoom } : { top: value * unit * zoom }} aria-hidden="true">{value}</span>
          ))}
        </button>
      ))}
      {shown.map(guide => (
        <div key={guide.id} role="separator" tabIndex={locked ? -1 : 0} className={`ruler-guide is-${guide.axis}${locked ? " is-locked" : ""}`}
          aria-orientation={guide.axis === "x" ? "vertical" : "horizontal"} aria-valuenow={guide.position} aria-valuemin={0}
          aria-valuemax={guide.axis === "x" ? width : height} aria-valuetext={format(guide.position)}
          aria-label={uiText(guide.axis === "x" ? "Vertical guide" : "Horizontal guide")}
          style={guide.axis === "x" ? { left: guide.position * zoom } : { top: guide.position * zoom }}
          onPointerDown={event => begin(event, { id: guide.id, axis: guide.axis, created: false })} {...handlers(guide.axis)}
          onKeyDown={event => {
            if (locked) return;
            const forward = guide.axis === "x" ? "ArrowRight" : "ArrowDown", back = guide.axis === "x" ? "ArrowLeft" : "ArrowUp";
            if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); finish({ ...guide, position: -1, created: false }); return; }
            if (event.key !== forward && event.key !== back) return;
            event.preventDefault();
            const delta = (event.shiftKey ? 10 : 1) * (event.key === forward ? 1 : -1);
            const limit = guide.axis === "x" ? width : height;
            finish({ ...guide, position: Math.min(limit, Math.max(0, guide.position + delta)), created: false });
          }} />
      ))}
    </>
  );
}

interface WorkspaceCanvasProps {
  project: OpenBioFigureProject;
  zoom: number;
  panning: boolean;
  proofView: ProofView;
  rulers: boolean;
  readOnly: boolean;
  onGuidesChange: (guides: GuideList, label: "Add guide" | "Move guide" | "Delete guide") => void;
  /** Workspace overlays such as the context bar, positioned inside the scrolling workspace. */
  children?: ReactNode;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  workspaceRef: RefObject<HTMLDivElement | null>;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  onPanStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPanMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPanEnd: () => void;
  onBackgroundChange: (color: string) => void;
  onZoomChange: (zoom: number) => void;
  onFitToScreen: () => void;
}

export function WorkspaceCanvas({
  project,
  zoom,
  panning,
  proofView,
  rulers,
  readOnly,
  onGuidesChange,
  children,
  canvasRef,
  workspaceRef,
  onDrop,
  onPanStart,
  onPanMove,
  onPanEnd,
  onBackgroundChange,
  onZoomChange,
  onFitToScreen,
}: WorkspaceCanvasProps) {
  return (
    <main className="workspace-column">
      <div className="workspace-ribbon">
        <span className="ribbon-cell">
          <span className="cell-label">{uiText("Sheet")}</span>
          <span className="ribbon-value">
            {project.document.width} × {project.document.height} px
          </span>
        </span>
        <span className="ribbon-cell">
          <span className="cell-label">{uiText("Preset")}</span>
          <span className="ribbon-value ribbon-preset">
            {project.document.preset}
          </span>
        </span>
        <label className="ribbon-cell background-control">
          <span className="cell-label">{uiText("Background")}</span>
          <input
            aria-label={uiText("Document background")}
            type="color"
            value={project.document.background}
            onChange={(event) => onBackgroundChange(event.currentTarget.value)}
          />
        </label>
        <div className="zoom-controls">
          <span className="cell-label">{uiText("Scale")}</span>
          <IconButton
            label={uiText("Zoom out")}
            onClick={() => onZoomChange(Math.max(0.1, Math.round((zoom - 0.1) * 100) / 100))}
          >
            <ZoomOut />
          </IconButton>
          <button
            type="button"
            className="zoom-value"
            onClick={onFitToScreen}
            title={uiText("Fit to screen")}
            aria-label={uiText('Zoom {{percent}}%. Fit to screen', {percent: Math.round(zoom * 100)})}
          >
            {Math.round(zoom * 100)}%
          </button>
          <IconButton
            label={uiText("Zoom in")}
            onClick={() => onZoomChange(Math.min(3, Math.round((zoom + 0.1) * 100) / 100))}
          >
            <ZoomIn />
          </IconButton>
        </div>
      </div>
      <div
        className={`workspace${panning ? " is-panning" : ""}`}
        ref={workspaceRef}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDrop={onDrop}
        onPointerDown={onPanStart}
        onPointerMove={onPanMove}
        onPointerUp={onPanEnd}
        data-testid="workspace"
      >
        <div
          className="canvas-scale-shell"
          style={{
            width: project.document.width * zoom,
            height: project.document.height * zoom,
          }}
        >
          <span className="sheet-dimension is-width" aria-hidden="true">
            <span>{project.document.width} px</span>
          </span>
          <span className="sheet-dimension is-height" aria-hidden="true">
            <span>{project.document.height} px</span>
          </span>
          <span className="sheet-trim" aria-hidden="true" />
          <div
            className={`canvas-transform${project.settings.grid.enabled ? " has-grid" : ""}${proofView === "none" ? "" : ` proof-${proofView}`}`}
            style={{
              transform: `scale(${zoom})`,
              width: project.document.width,
              height: project.document.height,
              ...(project.settings.grid.enabled
                ? ({
                    "--grid-size": `${project.settings.grid.size}px`,
                  } as CSSProperties)
                : {}),
            }}
          >
            <canvas
              ref={canvasRef}
              aria-label={uiText('{{product}} editable canvas', {product: product.displayName})}
            />
          </div>
          <RulersAndGuides project={project} zoom={zoom} rulers={rulers} readOnly={readOnly} onGuidesChange={onGuidesChange} />
        </div>
        {children}
        <svg className="proof-filters" aria-hidden="true" focusable="false" width="0" height="0">
          <defs>
            {Object.entries(PROOF_MATRICES).map(([mode, values]) => (
              <filter key={mode} id={`proof-${mode}`} colorInterpolationFilters="linearRGB">
                <feColorMatrix type="matrix" values={values} />
              </filter>
            ))}
          </defs>
        </svg>
      </div>
    </main>
  );
}
