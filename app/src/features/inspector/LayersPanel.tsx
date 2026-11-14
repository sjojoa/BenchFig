import { uiText } from "../../i18n/runtime";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Layers3,
  Lock,
  Type,
  Unlock,
} from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
// Rows hold their own eye and lock buttons, which also take pointer drags; the shared IconButton does not.
import { IconButton } from "../../components/ui/IconButton";
import type { LayerSnapshot } from "../../editor/FabricEditor";

type Zone = "above" | "below" | "inside";

interface LayersPanelProps {
  layers: LayerSnapshot[];
  onSelect: (id: string) => void;
  onToggle: (id: string, field: "visible" | "locked") => void;
  onMove: (id: string, direction: "up" | "down" | "out" | "in") => void;
  /** Sets one state on several layers as one step (drag-painting the eye or lock, Alt-click for the others). */
  onSetState: (ids: string[], field: "visible" | "locked", value: boolean) => void;
  onDrop: (id: string, targetId: string, zone: Zone) => void;
  onOpen: (id: string) => void;
}

// Pointer drop zones: the top quarter drops in front of a row, the bottom quarter behind it, and the
// middle half into a group (for other rows, the halves decide).
function zoneAt(event: PointerEvent<HTMLElement>, row: HTMLElement, group: boolean): Zone {
  const box = row.getBoundingClientRect(), at = (event.clientY - box.top) / Math.max(1, box.height);
  if (!group) return at < 0.5 ? "above" : "below";
  return at < 0.25 ? "above" : at > 0.75 ? "below" : "inside";
}

/**
 * The figure's layers as an accessible tree, front to back. Groups expand and collapse (Alt for all
 * levels below); a search keeps the groups that contain matches. Alt+Up and Alt+Down move a layer
 * among its siblings, Alt+Left moves it out of its group and Alt+Right into the group behind it.
 * Rows can be dragged in front of, behind or into another row. Dragging across the eye or lock
 * buttons paints the same state; Alt-click applies it to every other layer at that level.
 */
export function LayersPanel({ layers, onSelect, onToggle, onMove, onSetState, onDrop, onOpen }: LayersPanelProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const [focusId, setFocusId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; targetId: string | null; zone: Zone } | null>(null);
  const paint = useRef<{ field: "visible" | "locked"; value: boolean; ids: Set<string> } | null>(null);
  const tree = useRef<HTMLUListElement>(null);
  const byId = useMemo(() => new Map(layers.map(layer => [layer.id, layer])), [layers]);

  // Rows shown: a search shows matches and their ancestors (expanded); otherwise collapsed groups hide their members.
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle) {
      const keep = new Set<string>();
      for (const layer of layers) if (layer.name.toLowerCase().includes(needle)) {
        for (let current: LayerSnapshot | undefined = layer; current; current = current.parentId ? byId.get(current.parentId) : undefined) keep.add(current.id);
      }
      return layers.filter(layer => keep.has(layer.id));
    }
    const visible = (layer: LayerSnapshot): boolean => !layer.parentId || (expanded.has(layer.parentId) && visible(byId.get(layer.parentId)!));
    return layers.filter(visible);
  }, [layers, query, expanded, byId]);

  if (!layers.length)
    return (
      <div className="empty-state compact">
        <Layers3 />
        <p>{uiText("Add an object to create the first layer.")}</p>
      </div>
    );

  const descendants = (id: string): string[] => (byId.get(id)?.childIds ?? []).flatMap(child => [child, ...descendants(child)]);
  const toggleExpanded = (layer: LayerSnapshot, recursive: boolean) => setExpanded(current => {
    const next = new Set(current), open = !current.has(layer.id);
    for (const id of [layer.id, ...(recursive ? descendants(layer.id) : [])]) if (open) next.add(id); else next.delete(id);
    return next;
  });
  const focusRow = (id: string) => {
    setFocusId(id);
    window.requestAnimationFrame(() => tree.current?.querySelector<HTMLElement>(`[data-layer-id="${CSS.escape(id)}"]`)?.focus());
  };
  // Shows the selected layer: its groups expand and its row takes focus.
  const locate = () => {
    const selected = layers.find(layer => layer.selected);
    if (!selected) return;
    setQuery("");
    setExpanded(current => {
      const next = new Set(current);
      for (let parent = selected.parentId; parent; parent = byId.get(parent)?.parentId ?? null) next.add(parent);
      return next;
    });
    focusRow(selected.id);
  };
  const othersAtLevel = (layer: LayerSnapshot) => layers.filter(item => item.parentId === layer.parentId && item.id !== layer.id);
  const stateButton = (layer: LayerSnapshot, field: "visible" | "locked") => {
    const current = field === "visible" ? layer.visible : layer.locked;
    // The value a click sets: hidden for a visible layer, locked for an unlocked one, and the reverse.
    const value = field === "visible" ? !layer.visible : !layer.locked;
    const onClick = (event: MouseEvent<HTMLButtonElement>) => {
      if (event.altKey) {
        const others = othersAtLevel(layer).map(item => item.id);
        const target = field === "visible" ? !othersAtLevel(layer).every(item => !item.visible) : !othersAtLevel(layer).every(item => item.locked);
        if (others.length) onSetState(others, field, field === "visible" ? !target : target);
        return;
      }
      if (event.detail === 0) onToggle(layer.id, field);
    };
    const label = field === "visible"
      ? uiText(layer.visible ? "Hide {{name}}" : "Show {{name}}", { name: layer.name })
      : uiText(layer.locked ? "Unlock {{name}}" : "Lock {{name}}", { name: layer.name });
    return (
      <button
        type="button"
        className="icon-button"
        aria-label={label}
        title={label}
        data-paint-field={field}
        onClick={onClick}
        onPointerDown={event => {
          if (event.button !== 0 || event.altKey) return;
          paint.current = { field, value, ids: new Set([layer.id]) };
        }}
        onPointerEnter={event => {
          if (paint.current?.field === field && event.buttons === 1) paint.current.ids.add(layer.id);
        }}
      >
        {field === "visible" ? (current ? <Eye /> : <EyeOff />) : (current ? <Lock /> : <Unlock />)}
      </button>
    );
  };
  // One drag across eyes or locks is one step: every row passed gets the state the first click set.
  const finishPaint = () => {
    const stroke = paint.current;
    paint.current = null;
    if (stroke) onSetState([...stroke.ids], stroke.field, stroke.value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>, layer: LayerSnapshot, index: number) => {
    const group = layer.childIds.length > 0;
    const isOpen = expanded.has(layer.id) || Boolean(query.trim());
    if (event.altKey && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      onMove(layer.id, ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "out", ArrowRight: "in" } as const)[event.key as "ArrowUp"]);
      focusRow(layer.id);
      return;
    }
    const move = (to: LayerSnapshot | undefined) => { if (to) { event.preventDefault(); focusRow(to.id); } };
    // Arrow keys move between rows here rather than nudging the canvas selection.
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) event.stopPropagation();
    if (event.key === "ArrowDown") move(shown[index + 1]);
    else if (event.key === "ArrowUp") move(shown[index - 1]);
    else if (event.key === "Home") move(shown[0]);
    else if (event.key === "End") move(shown.at(-1));
    else if (event.key === "ArrowRight") {
      event.preventDefault();
      if (group && !isOpen) toggleExpanded(layer, false); else if (group) move(byId.get(layer.childIds[0]!));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (group && isOpen && !query.trim()) toggleExpanded(layer, false); else if (layer.parentId) move(byId.get(layer.parentId));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(layer.id);
    }
  };

  const tabbable = shown.some(layer => layer.id === focusId) ? focusId : (shown.find(layer => layer.selected) ?? shown[0])?.id;
  return (
    <div className="layer-panel-content" onPointerUp={() => { finishPaint(); setDrag(null); }}
      onPointerLeave={() => { if (paint.current) finishPaint(); setDrag(null); }}>
      <div className="layer-list-heading">
        <span>{layers.length}{uiText("layers")}</span>
        <small>{uiText("Front to back")}</small>
      </div>
      <div className="layer-tools">
        <input type="search" value={query} placeholder={uiText("Find layers")} aria-label={uiText("Find layers")}
          onChange={event => setQuery(event.currentTarget.value)} />
        <IconButton label={uiText("Locate the selection in the layers")} onClick={locate} disabled={!layers.some(layer => layer.selected)}>
          <Crosshair />
        </IconButton>
      </div>
      {query.trim() && !shown.length && <p className="layer-empty" role="status">{uiText("No layers match.")}</p>}
      <ul className="layer-list" role="tree" aria-label={uiText("Layers")} aria-multiselectable="true" ref={tree}>
        {shown.map((layer, index) => {
          const group = layer.childIds.length > 0;
          const isOpen = expanded.has(layer.id) || Boolean(query.trim());
          const dropping = drag?.targetId === layer.id ? ` is-drop-${drag.zone}` : "";
          return (
            <li
              key={layer.id}
              role="treeitem"
              aria-level={layer.depth + 1}
              aria-selected={layer.selected}
              aria-expanded={group ? isOpen : undefined}
              aria-setsize={layer.siblings}
              aria-posinset={layer.position + 1}
              aria-label={layer.name}
              aria-description={[layer.description, !layer.effectiveVisible ? uiText("Hidden") : "", layer.effectiveLocked ? uiText("Locked") : ""].filter(Boolean).join(". ") || undefined}
              tabIndex={layer.id === tabbable ? 0 : -1}
              data-layer-id={layer.id}
              className={`layer-row${layer.selected ? " is-selected" : ""}${layer.effectiveVisible ? "" : " is-hidden"}${layer.effectiveLocked ? " is-locked" : ""}${dropping}`}
              style={{ paddingInlineStart: `${layer.depth * 14}px` }}
              onFocus={event => { if (event.target === event.currentTarget) setFocusId(layer.id); }}
              onKeyDown={event => { if (event.target === event.currentTarget) onKeyDown(event, layer, index); }}
              onPointerMove={event => {
                if (!drag || drag.id === layer.id) return;
                const zone = zoneAt(event, event.currentTarget, group);
                if (drag.targetId !== layer.id || drag.zone !== zone) setDrag({ ...drag, targetId: layer.id, zone });
              }}
            >
              <button
                type="button"
                className="layer-main"
                title={layer.description}
                tabIndex={-1}
                onClick={() => onSelect(layer.id)}
                onDoubleClick={() => { if (group) onOpen(layer.id); }}
                onPointerDown={event => {
                  if (event.button !== 0) return;
                  setDrag({ id: layer.id, targetId: null, zone: "above" });
                }}
                onPointerUp={() => {
                  const current = drag;
                  setDrag(null);
                  if (current?.targetId && current.targetId !== current.id) onDrop(current.id, current.targetId, current.zone);
                }}
              >
                <span className={`kind-dot kind-${layer.kind}`} aria-hidden="true">
                  {layer.kind === "text" && <Type />}
                </span>
                <span>
                  <strong>{layer.name}</strong>
                  <small>{layer.kind}</small>
                </span>
              </button>
              {group && (
                <button type="button" className="icon-button layer-disclosure" tabIndex={-1}
                  aria-label={uiText(isOpen ? "Collapse {{name}}" : "Expand {{name}}", { name: layer.name })}
                  title={uiText(isOpen ? "Collapse {{name}}" : "Expand {{name}}", { name: layer.name })}
                  onClick={event => toggleExpanded(layer, event.altKey)}>
                  {isOpen ? <ChevronDown /> : <ChevronRight />}
                </button>
              )}
              {stateButton(layer, "visible")}
              {stateButton(layer, "locked")}
              <span className="layer-move">
                <IconButton
                  label={uiText("Move {{name}} up", {name: layer.name})}
                  onClick={() => onMove(layer.id, "up")}
                  disabled={layer.position === 0}
                >
                  <ArrowUp />
                </IconButton>
                <IconButton
                  label={uiText("Move {{name}} down", {name: layer.name})}
                  onClick={() => onMove(layer.id, "down")}
                  disabled={layer.position === layer.siblings - 1}
                >
                  <ArrowDown />
                </IconButton>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
