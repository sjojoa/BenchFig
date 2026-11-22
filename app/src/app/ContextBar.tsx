import { uiText } from "../i18n/runtime";
import {
  Atom, AlignCenterHorizontal, AlignHorizontalSpaceAround, ChartNoAxesCombined, ClipboardPaste, CircleDashed, Copy, Crop, EyeOff, FlipHorizontal2,
  FlipVertical2, Group, Lock, Minus, MoreHorizontal, PanelRight, Paintbrush, PenTool, Pin, PinOff, Plus, RefreshCw, Trash2, Ungroup, Unlock, ZoomIn,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { CommandSurface } from "../editor/commands";
import type { SelectionSnapshot } from "../editor/FabricEditor";
import type { ContextBarMode } from "../domain/preferences/preferences";
import type { UiKey } from "../i18n/runtime";

interface ContextBarProps {
  selection: SelectionSnapshot | null;
  zoom: number;
  workspaceRef: RefObject<HTMLDivElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  commands: CommandSurface;
  mode: ContextBarMode;
  /** A gesture, a load, a switch or a blocking dialog is in progress. */
  suppressed: boolean;
  /** Incremented by Ctrl+. to move focus into the bar. */
  focusRequest: number;
  /** The translated Edit plot label (data namespace). */
  editPlotLabel: string;
}

interface Action { key: string; command: string; params?: Record<string, unknown>; label: UiKey | null; text?: string; icon: ReactNode; pressed?: boolean }

const GAP = 28, MARGIN = 8, MIN_WORKSPACE = 480;

function actionsFor(selection: SelectionSnapshot, editPlot: string): Action[] {
  const actions: Action[] = [];
  if (selection.count > 1) {
    actions.push({ key: "group", command: "command-group", label: "Group selection", icon: <Group /> },
      { key: "space", command: "command-distribute", params: { axis: "horizontal", mode: "edges" }, label: "Space evenly", icon: <AlignHorizontalSpaceAround /> });
  } else if (selection.kind === "svg" && selection.structure) actions.push({ key: "structure", command: "command-structure", label: "Edit structure", icon: <Atom /> });
  else if (selection.kind === "svg") actions.push({ key: "artwork", command: "command-edit-artwork", label: "Edit artwork", icon: <PenTool /> });
  else if (selection.kind === "plot") actions.push({ key: "plot", command: "command-edit-plot", label: null, text: editPlot, icon: <ChartNoAxesCombined /> });
  else if (selection.kind === "image") actions.push(
    { key: "crop", command: "command-reset-crop", label: "Reset crop", icon: <Crop /> },
    { key: "round", command: "command-round-crop", label: "Circle crop", icon: <CircleDashed />, pressed: selection.round },
    { key: "inset", command: "command-zoom-inset", label: "Add zoom inset", icon: <ZoomIn /> },
    { key: "replace", command: "command-replace-image", label: "Replace image", icon: <RefreshCw /> },
    { key: "flip-x", command: "command-flip", params: { axis: "x" }, label: "Flip horizontal", icon: <FlipHorizontal2 />, pressed: selection.flipX },
    { key: "flip-y", command: "command-flip", params: { axis: "y" }, label: "Flip vertical", icon: <FlipVertical2 />, pressed: selection.flipY });
  else if (selection.kind === "group") actions.push({ key: "ungroup", command: "command-ungroup", label: "Ungroup selection", icon: <Ungroup /> });
  else if (selection.kind === "text") actions.push(
    { key: "smaller", command: "command-font-size", params: { delta: -2 }, label: "Decrease font size", icon: <Minus /> },
    { key: "larger", command: "command-font-size", params: { delta: 2 }, label: "Increase font size", icon: <Plus /> });
  actions.push(
    { key: "copy-style", command: "command-copy-style", label: "Copy style", icon: <Paintbrush /> },
    { key: "paste-style", command: "command-paste-style", label: "Paste style", icon: <ClipboardPaste /> },
    { key: "duplicate", command: "command-duplicate", label: "Duplicate selection", icon: <Copy /> },
    { key: "lock", command: "command-toggle-lock", label: selection.locked ? "Unlock selection" : "Lock selection", icon: selection.locked ? <Unlock /> : <Lock /> },
    { key: "delete", command: "command-delete", label: "Delete selection", icon: <Trash2 /> });
  return actions;
}

/**
 * The contextual task bar: registry actions for the selected kind, 28 px below the selection and
 * clamped inside the workspace, or pinned to its top. A toolbar with a roving tab stop; Ctrl+. focuses it.
 */
export function ContextBar({ selection, zoom, workspaceRef, canvasRef, commands, mode, suppressed, focusRequest, editPlotLabel }: ContextBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [menu, setMenu] = useState<"align" | "more" | null>(null);
  const [tick, setTick] = useState(0);
  const visible = Boolean(selection) && mode !== "hidden" && !suppressed;
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const refresh = () => setTick(value => value + 1);
    workspace.addEventListener("scroll", refresh, { passive: true });
    window.addEventListener("resize", refresh);
    return () => { workspace.removeEventListener("scroll", refresh); window.removeEventListener("resize", refresh); };
  }, [workspaceRef]);
  useLayoutEffect(() => {
    const workspace = workspaceRef.current, canvas = canvasRef.current, bar = barRef.current;
    if (!visible || !workspace || !canvas || !bar || !selection || workspace.clientWidth < MIN_WORKSPACE) { setPosition(null); return; }
    const area = workspace.getBoundingClientRect(), sheet = canvas.getBoundingClientRect();
    const { width, height } = bar.getBoundingClientRect();
    const minLeft = workspace.scrollLeft + MARGIN, maxLeft = workspace.scrollLeft + workspace.clientWidth - width - MARGIN;
    const minTop = workspace.scrollTop + MARGIN, maxTop = workspace.scrollTop + workspace.clientHeight - height - MARGIN;
    if (mode === "pinned") { setPosition({ left: Math.max(minLeft, (minLeft + maxLeft) / 2), top: minTop }); return; }
    const box = selection.bounds;
    const left = sheet.left - area.left + workspace.scrollLeft + (box.left + box.width / 2) * zoom - width / 2;
    const top = sheet.top - area.top + workspace.scrollTop + (box.top + box.height) * zoom + GAP;
    setPosition({ left: Math.min(Math.max(left, minLeft), Math.max(minLeft, maxLeft)), top: Math.min(Math.max(top, minTop), Math.max(minTop, maxTop)) });
  }, [visible, selection, zoom, mode, tick, workspaceRef, canvasRef]);
  useEffect(() => { setMenu(null); setActive(0); }, [selection?.id, selection?.count, selection?.kind]);
  useEffect(() => { if (!visible) setMenu(null); }, [visible]);
  useEffect(() => {
    if (focusRequest && visible) buttons.current[active]?.focus();
  }, [focusRequest]);
  // While a menu is open it owns Escape wherever the focus is, ahead of the editor (where Escape would
  // also leave an open group, instance or repeat) and of the shortcuts: Escape closes the menu alone and
  // returns to its button. A press outside the bar closes it, so no gesture runs under an open menu.
  useEffect(() => {
    if (!menu || !visible) return;
    const bar = barRef.current;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
      bar?.querySelector<HTMLElement>('[aria-haspopup][aria-expanded="true"]')?.focus();
    };
    const onPress = (event: PointerEvent) => { if (!bar?.contains(event.target as Node)) setMenu(null); };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPress, true);
    return () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onPress, true); };
  }, [menu, visible]);
  if (!visible || !selection) return null;
  const actions = actionsFor(selection, editPlotLabel);
  const count = actions.length + 2;
  const triggers = { align: actions.length, more: actions.length + 1 } as const;
  // The keys the bar uses move its focus or close its menu and stop there: they never also reach the
  // figure's shortcuts, where the arrows nudge the selection.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = (event.target as HTMLElement).closest('[role="menu"]');
    const consume = () => { event.preventDefault(); event.stopPropagation(); };
    // An open menu owns Up and Down from its button as well as from its items, with or without Shift;
    // from the button they enter it at its first or last item. Home and End move through its items.
    if (menu && (event.key === "ArrowDown" || event.key === "ArrowUp" || (list && (event.key === "Home" || event.key === "End")))) {
      consume();
      const items = [...(barRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
      const at = items.indexOf(event.target as HTMLElement), down = event.key === "ArrowDown";
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : at < 0 ? (down ? 0 : items.length - 1) : (at + (down ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
      return;
    }
    // Left, Right, Home and End move along the bar; leaving a menu's button or items closes the menu.
    const moves: Record<string, number> = { ArrowRight: active + 1, ArrowLeft: active - 1, Home: 0, End: count - 1 };
    if (!(event.key in moves)) return;
    consume();
    const next = (moves[event.key]! + count) % count;
    setActive(next);
    buttons.current[next]?.focus();
  };
  // A menu stays open only while the focus is on its button or its items.
  const onFocus = (index: number) => {
    setActive(index);
    if (menu && index !== triggers[menu]) setMenu(null);
  };
  // Opening a menu gives its button the focus (a click does not focus a button in every browser), so the
  // menu's keys reach it.
  const toggle = (name: "align" | "more") => () => {
    setMenu(menu === name ? null : name);
    buttons.current[triggers[name]]?.focus();
  };
  const button = (index: number, label: string, icon: ReactNode, run: () => void, reason: string | null, extra: ButtonHTMLAttributes<HTMLButtonElement> = {}) => (
    <button key={index} ref={element => { buttons.current[index] = element; }} type="button" className="icon-button"
      tabIndex={index === active ? 0 : -1} aria-label={label} title={reason ? `${label} — ${reason}` : label}
      aria-disabled={reason ? true : undefined} aria-description={reason ?? undefined}
      onFocus={() => onFocus(index)} onClick={() => { if (!reason) run(); }} {...extra}>{icon}</button>
  );
  return (
    <div ref={barRef} className={`context-bar${mode === "pinned" ? " is-pinned" : ""}`} role="toolbar"
      aria-label={uiText("Selection actions")} onKeyDown={onKeyDown}
      onBlur={event => { if (menu && !event.currentTarget.contains(event.relatedTarget as Node | null)) setMenu(null); }}
      style={position ? { left: position.left, top: position.top } : { visibility: "hidden" }}>
      {actions.map((action, index) => button(index, action.label ? uiText(action.label) : action.text ?? "", action.icon,
        () => commands.run(action.command, action.params), commands.reason(action.command, action.params),
        action.pressed === undefined ? {} : { "aria-pressed": action.pressed }))}
      {button(triggers.align, uiText("Align"), <AlignCenterHorizontal />, toggle("align"),
        commands.reason("command-align", { mode: "left" }), { "aria-haspopup": "menu", "aria-expanded": menu === "align" })}
      {button(triggers.more, uiText("More actions"), <MoreHorizontal />, toggle("more"), null,
        { "aria-haspopup": "menu", "aria-expanded": menu === "more" })}
      {menu === "align" && <div className="context-bar-menu" role="menu">
        {(["left", "center", "right", "top", "middle", "bottom"] as const).map(alignMode => (
          <button key={alignMode} type="button" role="menuitem" onClick={() => { setMenu(null); commands.run("command-align", { mode: alignMode }); }}>
            {uiText(({ left: "Align left", center: "Align horizontal center", right: "Align right", top: "Align top",
              middle: "Align vertical center", bottom: "Align bottom" } as const)[alignMode])}
          </button>
        ))}
      </div>}
      {menu === "more" && <div className="context-bar-menu" role="menu">
        <button type="button" role="menuitem" onClick={() => { setMenu(null); commands.run("command-context-bar", { mode: mode === "pinned" ? "auto" : "pinned" }); }}>
          {mode === "pinned" ? <PinOff /> : <Pin />}{mode === "pinned" ? uiText("Unpin bar") : uiText("Pin bar")}</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); commands.run("command-context-bar", { mode: "hidden" }); }}>
          <EyeOff />{uiText("Hide bar")}</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(null); commands.run("command-open-inspector"); }}>
          <PanelRight />{uiText("Open inspector")}</button>
      </div>}
    </div>
  );
}
