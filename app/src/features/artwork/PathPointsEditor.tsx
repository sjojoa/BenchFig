import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { uiText } from "../../i18n/runtime";
import { NumberField } from "../../components/ui/NumberField";
import { InputError } from "../../domain/security/input";
import {
  deleteAnchor, insertAnchor, joinEndpoints, moveAnchor, moveHandle, nearestSegment, parsePath, samplePath, serializePath,
  setAnchorKind, splitAt, type AnchorKind, type PathModel, type Point,
} from "../../domain/geometry/pathModel";

type Target = { path: number; index: number };
type Drag = { kind: "anchor"; start: Point; origin: PathModel } | { kind: "handle"; side: "in" | "out"; target: Target; origin: PathModel }
  | { kind: "marquee"; start: Point; end: Point };

const key = (target: Target) => `${target.path}:${target.index}`;

/**
 * Anchor and handle editing for one SVG path, in the path's own coordinates. A drag, a nudge or a
 * button is one change of the artwork draft; the path data is rewritten only where geometry changed,
 * and anything the model cannot represent exactly is refused while the path stays as it was.
 * Hit priority is handle, then anchor, then segment (double-click adds a point there).
 */
export function PathPointsEditor({ d, onChange }: { d: string; onChange: (d: string) => void }) {
  const parsed = useMemo(() => { try { return { model: parsePath(d), error: null }; } catch (error) {
    return { model: null, error: error instanceof InputError ? error.message : uiText("This path cannot be edited point by point.") }; } }, [d]);
  const [preview, setPreview] = useState<PathModel | null>(null);
  const [selected, setSelected] = useState<Target[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Smooth or corner chosen for an anchor whose geometry did not change (path data cannot store it),
  // kept until the path changes and is read again.
  const [kinds, setKinds] = useState<Record<string, AnchorKind>>({});
  const drag = useRef<Drag | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => { setPreview(null); setError(null); setKinds({}); }, [d]);
  const base = useMemo(() => parsed.model && Object.keys(kinds).length ? { ...parsed.model, subpaths: parsed.model.subpaths.map((subpath, path) => ({ ...subpath,
    anchors: subpath.anchors.map((anchor, index) => { const kind = kinds[key({ path, index })]; return kind ? { ...anchor, kind } : anchor; }) })) } : parsed.model, [parsed.model, kinds]);
  const model = preview ?? base;
  const samples = useMemo(() => model ? samplePath(model, 24) : [], [model]);
  const box = useMemo(() => {
    const points = [...samples.flat(), ...(model?.subpaths.flatMap(subpath => subpath.anchors.flatMap(anchor => [anchor, anchor.in, anchor.out].filter((item): item is Point => Boolean(item)))) ?? [])];
    if (!points.length) return { x: 0, y: 0, size: 100 };
    const xs = points.map(point => point.x), ys = points.map(point => point.y);
    const minX = Math.min(...xs), minY = Math.min(...ys), size = Math.max(1e-6, Math.max(...xs) - minX, Math.max(...ys) - minY);
    return { x: minX - size * 0.08, y: minY - size * 0.08, size: size * 1.16 };
  }, [samples, model]);
  if (!model) return <p className="artwork-hint" role="status">{parsed.error}</p>;

  // Screen pixels to path units through the drawing's own screen transform, which includes how the
  // square view box is fitted into the element (it need not be square on screen).
  const screenMatrix = () => svg.current?.getScreenCTM() ?? null;
  const unit = () => { const matrix = screenMatrix(); return matrix && matrix.a > 0 ? 1 / matrix.a : box.size / 320; };
  const toPath = (event: PointerEvent<SVGElement>): Point => {
    const matrix = screenMatrix();
    if (!matrix) return { x: box.x, y: box.y };
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: point.x, y: point.y };
  };
  const commit = (next: PathModel) => {
    try {
      const text = serializePath(next, parsed.model!);
      // The written path is read back and checked before it reaches the draft.
      parsePath(text);
      setError(null);
      if (text !== d) onChange(text);
    } catch (problem) {
      setError(problem instanceof InputError ? problem.message : uiText("That change cannot be represented exactly."));
    } finally { setPreview(null); }
  };
  const attempt = (change: () => PathModel) => {
    try { commit(change()); } catch (problem) { setError(problem instanceof InputError ? problem.message : uiText("That change cannot be represented exactly.")); }
  };
  const moveSelected = (from: PathModel, dx: number, dy: number) => selected.reduce((next, target) => moveAnchor(next, target.path, target.index, dx, dy), from);
  // Shift keeps a drag on 45-degree directions.
  const constrain = (dx: number, dy: number, shift: boolean) => {
    if (!shift) return { dx, dy };
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), length = Math.hypot(dx, dy);
    return { dx: Math.cos(angle) * length, dy: Math.sin(angle) * length };
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const state = drag.current;
    if (!state) return;
    const point = toPath(event);
    if (state.kind === "anchor") { const { dx, dy } = constrain(point.x - state.start.x, point.y - state.start.y, event.shiftKey); setPreview(moveSelected(state.origin, dx, dy)); }
    else if (state.kind === "handle") {
      // Shift keeps the handle on 45-degree directions from its anchor; Alt moves it without its twin.
      const owner = state.origin.subpaths[state.target.path]!.anchors[state.target.index]!;
      const { dx, dy } = constrain(point.x - owner.x, point.y - owner.y, event.shiftKey);
      setPreview(moveHandle(state.origin, state.target.path, state.target.index, state.side, { x: owner.x + dx, y: owner.y + dy }, event.altKey));
    }
    else { state.end = point; setPreview(current => current ?? model); }
  };
  // The keyboard follows the pointer: Escape during a drag must reach this editor, not the dialog.
  const grab = (event: PointerEvent<SVGElement>) => {
    svg.current?.setPointerCapture(event.pointerId);
    svg.current?.focus({ preventScroll: true });
  };
  const onPointerUp = () => {
    const state = drag.current;
    drag.current = null;
    if (!state) return;
    if (state.kind === "marquee") {
      const [x1, x2] = [Math.min(state.start.x, state.end.x), Math.max(state.start.x, state.end.x)], [y1, y2] = [Math.min(state.start.y, state.end.y), Math.max(state.start.y, state.end.y)];
      setSelected(model.subpaths.flatMap((subpath, path) => subpath.anchors.flatMap((anchor, index) =>
        anchor.x >= x1 && anchor.x <= x2 && anchor.y >= y1 && anchor.y <= y2 ? [{ path, index }] : [])));
      setPreview(null);
    } else if (preview) commit(preview);
  };
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key === "Escape" && drag.current) {
      // Escape abandons the drag in progress: nothing is written, and the release that follows does nothing.
      event.preventDefault(); event.stopPropagation();
      drag.current = null;
      setPreview(null);
      return;
    }
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[event.key] && selected.length) { event.preventDefault(); event.stopPropagation(); attempt(() => moveSelected(model, ...moves[event.key]!)); }
    else if ((event.key === "Delete" || event.key === "Backspace") && selected.length === 1) { event.preventDefault(); event.stopPropagation(); attempt(() => deleteAnchor(model, selected[0]!.path, selected[0]!.index)); setSelected([]); }
  };
  const first = selected[0];
  const anchor = first ? model.subpaths[first.path]?.anchors[first.index] : undefined;
  const radius = 4 * unit();
  const setKind = (kind: AnchorKind) => {
    if (!first) return;
    setKinds(current => ({ ...current, [key(first)]: kind }));
    attempt(() => setAnchorKind(model, first.path, first.index, kind));
  };

  return (
    <div className="path-points">
      <svg ref={svg} className="path-points-canvas" viewBox={`${box.x} ${box.y} ${box.size} ${box.size}`} tabIndex={0} role="application"
        aria-label={uiText("Path points. Arrow keys move the selected points; Delete removes one.")}
        onPointerMove={onPointerMove} onPointerUp={onPointerUp} onKeyDown={onKeyDown}
        onPointerDown={event => {
          if (event.target !== event.currentTarget && !(event.target instanceof SVGPolylineElement)) return;
          grab(event);
          const point = toPath(event);
          drag.current = { kind: "marquee", start: point, end: point };
        }}
        onDoubleClick={event => {
          // Handles and anchors come before segments: a double-click on one adds nothing.
          if (event.target !== event.currentTarget && !(event.target instanceof SVGPolylineElement)) return;
          const hit = nearestSegment(model, toPath(event as unknown as PointerEvent<SVGSVGElement>), 6 * unit());
          if (hit) attempt(() => insertAnchor(model, hit.path, hit.segment, hit.t));
        }}>
        {samples.map((points, index) => <polyline key={index} points={points.map(point => `${point.x},${point.y}`).join(" ")} className="path-points-line" data-subpath={index} />)}
        {model.subpaths.map((subpath, path) => subpath.anchors.map((item, index) => {
          const target = { path, index }, active = selected.some(entry => key(entry) === key(target));
          return (
            <rect key={key(target)} x={item.x - radius} y={item.y - radius} width={radius * 2} height={radius * 2} data-anchor={key(target)}
              className={`path-points-anchor${active ? " is-selected" : ""}${item.kind === "smooth" ? " is-smooth" : ""}`}
              onPointerDown={event => {
                event.stopPropagation();
                grab(event);
                const next = event.shiftKey ? (active ? selected.filter(entry => key(entry) !== key(target)) : [...selected, target]) : active ? selected : [target];
                setSelected(next);
                drag.current = { kind: "anchor", start: toPath(event), origin: model };
              }} />
          );
        }))}
        {/* Handles are drawn last, so where one covers an anchor the handle is hit first. */}
        {selected.map(target => {
          const item = model.subpaths[target.path]?.anchors[target.index];
          return item && (["in", "out"] as const).map(side => item[side] && (
            <g key={`${key(target)}:${side}`}>
              <line x1={item.x} y1={item.y} x2={item[side]!.x} y2={item[side]!.y} className="path-points-handle-line" />
              <circle cx={item[side]!.x} cy={item[side]!.y} r={radius * 0.8} className="path-points-handle" data-handle={`${key(target)}:${side}`}
                onPointerDown={event => { event.stopPropagation(); grab(event); drag.current = { kind: "handle", side, target, origin: model }; }} />
            </g>
          ));
        })}
        {drag.current?.kind === "marquee" && (() => { const state = drag.current as Extract<Drag, { kind: "marquee" }>; return <rect className="path-points-marquee" x={Math.min(state.start.x, state.end.x)} y={Math.min(state.start.y, state.end.y)}
          width={Math.abs(state.end.x - state.start.x)} height={Math.abs(state.end.y - state.start.y)} />; })()}
      </svg>
      {error && <p className="artwork-error" role="alert">{error}</p>}
      <div className="path-points-actions">
        <button type="button" className="button" disabled={selected.length !== 1} aria-pressed={anchor?.kind === "smooth"} onClick={() => setKind("smooth")}>{uiText("Smooth")}</button>
        <button type="button" className="button" disabled={selected.length !== 1} aria-pressed={anchor?.kind === "corner"} onClick={() => setKind("corner")}>{uiText("Corner")}</button>
        <button type="button" className="button" disabled={selected.length !== 1} onClick={() => { if (first) { attempt(() => deleteAnchor(model, first.path, first.index)); setSelected([]); } }}>{uiText("Delete point")}</button>
        <button type="button" className="button" disabled={selected.length !== 1} onClick={() => { if (first) { attempt(() => splitAt(model, first.path, first.index)); setSelected([]); } }}>{uiText("Split")}</button>
        <button type="button" className="button" disabled={selected.length !== 2} onClick={() => {
          const [a, b] = selected;
          if (a && b) attempt(() => joinEndpoints(model, a.path, b.path));
          setSelected([]);
        }}>{uiText("Join")}</button>
      </div>
      {anchor && first && (
        <div className="input-grid">
          {/* Coordinates in the drawing's own plane, kept at full precision; not page lengths. */}
          <NumberField label="X" length={false} precision={10} value={anchor.x} historyLabel="Edit artwork"
            onChange={x => attempt(() => moveAnchor(model, first.path, first.index, x - anchor.x, 0))} deferred />
          <NumberField label="Y" length={false} precision={10} value={anchor.y} historyLabel="Edit artwork"
            onChange={y => attempt(() => moveAnchor(model, first.path, first.index, 0, y - anchor.y))} deferred />
        </div>
      )}
    </div>
  );
}
