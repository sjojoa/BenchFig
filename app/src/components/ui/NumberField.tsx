import { translateText, uiText } from "../../i18n/runtime";
import { createContext, useContext, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatLength, parseLength, parseNumber, roundTo, UNIT_PX, type LengthUnit } from "../../domain/geometry/units";
import { UndoGroupContext } from "../../features/inspector/undoGroup";
import type { HistoryLabel } from "../../editor/FabricEditor";

interface NumberFieldProps {
  label: string;
  /** The current value in document pixels (or plain units), or null when a multiple selection differs. */
  value: number | null;
  onChange: (value: number) => void;
  /** Lengths accept units and expressions such as `12mm`, `3.5 in` or `10mm+2`; other fields accept numbers and arithmetic. */
  length?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
  disabled?: boolean;
  /** Applies typed text on Enter or blur instead of on every keystroke (plots and groups rebuild on resize). */
  deferred?: boolean;
  /** The undo step one focus or one label scrub of this field records. */
  historyLabel: HistoryLabel;
  /** Decimals kept in the value (4 by default); coordinates in a drawing's own plane need more. */
  precision?: number;
}

/**
 * A numeric field: Up and Down step by 1 (Shift 10, Alt 0.1), dragging the label scrubs 2 px per step,
 * and one focus or one scrub is one undo step; Escape restores the value from before it. Typed text
 * is parsed by a bounded expression parser, never evaluated as code.
 */
/**
 * The figure's display unit for lengths. Values stay CSS pixels (96 per inch) in the figure; fields
 * show them in this unit, read bare numbers and expressions in it, and step by whole units of it.
 */
export const DisplayUnitContext = createContext<LengthUnit>("px");

export function NumberField({ label, value, onChange, length = true, min = -1_000_000, max = 1_000_000, integer, disabled, deferred, historyLabel, precision = 4 }: NumberFieldProps) {
  const controls = useContext(UndoGroupContext);
  // Angles, counts and ratios are dimensionless; only lengths follow the display unit.
  const unit: LengthUnit = useContext(DisplayUnitContext), shownUnit: LengthUnit = length ? unit : "px";
  const open = useRef(false);
  const scrub = useRef<{ x: number; start: number; pointer: number } | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  // Pixels show two decimals as before; physical units need four (0.01 mm is under a twentieth of a pixel).
  const display = (px: number) => length ? formatLength(px, shownUnit, shownUnit === "px" ? 2 : 4) : String(roundTo(px, precision));
  const shown = value === null ? "" : display(value);
  const begin = () => { if (controls && !open.current) { open.current = true; controls.begin(historyLabel); } };
  const end = (cancel: boolean) => { if (controls && open.current) { open.current = false; controls.end(cancel); } };
  useEffect(() => () => end(false), []);
  const clamp = (next: number) => {
    const bounded = Math.min(max, Math.max(min, next));
    return integer ? Math.round(bounded) : roundTo(bounded, precision);
  };
  const apply = (next: number) => { const bounded = clamp(next); onChange(bounded); return bounded; };
  // One step is one display unit (Shift ten, Alt a tenth), expressed in pixels.
  const step = (event: { shiftKey: boolean; altKey: boolean }) => (event.shiftKey ? 10 : event.altKey && !integer ? 0.1 : 1) * (length ? UNIT_PX[shownUnit] : 1);
  const parse = (text: string) => {
    const parsed = length ? parseLength(text, shownUnit) : parseNumber(text);
    return parsed !== null && parsed >= min && parsed <= max && (!integer || Number.isInteger(parsed)) ? parsed : null;
  };
  const commitDraft = () => {
    const parsed = draft === null ? null : parse(draft);
    if (deferred && parsed !== null && parsed !== value) onChange(parsed);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      begin();
      const next = apply((value ?? 0) + (event.key === "ArrowUp" ? 1 : -1) * step(event));
      setDraft(display(next));
      setInvalid(false);
    } else if (event.key === "Escape" && open.current) {
      event.preventDefault();
      end(true);
      setDraft(null);
      setInvalid(false);
    } else if (event.key === "Enter") {
      commitDraft();
      setDraft(null);
      end(false);
    }
  };
  const onLabelPointerDown = (event: PointerEvent<HTMLSpanElement>) => {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    scrub.current = { x: event.clientX, start: value ?? 0, pointer: event.pointerId };
    begin();
  };
  const onLabelPointerMove = (event: PointerEvent<HTMLSpanElement>) => {
    const state = scrub.current;
    if (!state || state.pointer !== event.pointerId) return;
    const steps = Math.trunc((event.clientX - state.x) / 2);
    if (steps) setDraft(display(apply(state.start + steps * step(event))));
  };
  const onLabelPointerUp = (event: PointerEvent<HTMLSpanElement>) => {
    if (scrub.current?.pointer !== event.pointerId) return;
    scrub.current = null;
    setDraft(null);
    end(false);
  };
  useEffect(() => {
    if (!scrub.current) return;
    const cancel = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || !scrub.current) return;
      scrub.current = null;
      setDraft(null);
      end(true);
    };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  });
  return (
    <label className={`field number-field${value === null ? " is-mixed" : ""}`}>
      <span className="number-field-label" onPointerDown={onLabelPointerDown} onPointerMove={onLabelPointerMove}
        onPointerUp={onLabelPointerUp} onPointerCancel={onLabelPointerUp}>{translateText(label)}</span>
      <input
        type="text"
        inputMode="decimal"
        role="spinbutton"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        aria-valuenow={value ?? undefined}
        aria-valuemin={min > -1_000_000 ? min : undefined}
        aria-valuemax={max < 1_000_000 ? max : undefined}
        aria-valuetext={value === null ? uiText("Mixed") : `${shown}${length ? " " + shownUnit : ""}`}
        aria-invalid={invalid || undefined}
        placeholder={value === null ? "—" : undefined}
        value={draft ?? shown}
        onFocus={begin}
        onBlur={() => { commitDraft(); setDraft(null); setInvalid(false); end(false); }}
        onKeyDown={onKeyDown}
        onChange={(event) => {
          const text = event.currentTarget.value;
          setDraft(text);
          const parsed = parse(text);
          setInvalid(parsed === null && text.trim() !== "");
          if (parsed !== null && !deferred) { begin(); onChange(parsed); }
        }}
      />
    </label>
  );
}
