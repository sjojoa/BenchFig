import { createContext, useContext, useEffect, useRef, type KeyboardEvent } from "react";
import type { HistoryLabel } from "../../editor/FabricEditor";

export interface UndoGroupControls {
  begin: (label: HistoryLabel) => void;
  end: (cancel: boolean) => void;
}

/** Provided by the shell around the inspector; without it, every field edit is its own step. */
export const UndoGroupContext = createContext<UndoGroupControls | null>(null);

/**
 * Field handlers that make one focus of a field, or one pointer scrub of a slider, a single undo step:
 * the group opens on focus or pointer down and ends on blur or pointer up; Escape in the field
 * restores the value from before the group, without a step. An unmounting field ends its group.
 */
export function useUndoGroup() {
  const controls = useContext(UndoGroupContext);
  const open = useRef(false);
  useEffect(() => () => {
    if (open.current) controls?.end(false);
    open.current = false;
  }, [controls]);
  return (label: HistoryLabel) => {
    const begin = () => {
      if (!controls || open.current) return;
      open.current = true;
      controls.begin(label);
    };
    const end = (cancel: boolean) => {
      if (!controls || !open.current) return;
      open.current = false;
      controls.end(cancel);
    };
    return {
      onFocus: begin,
      onPointerDown: begin,
      onBlur: () => end(false),
      onPointerUp: () => end(false),
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key === "Escape" && open.current) {
          event.preventDefault();
          end(true);
        } else if (event.key === "Enter") end(false);
        else begin();
      },
    };
  };
}
