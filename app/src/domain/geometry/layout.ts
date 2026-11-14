import type { Box } from "./snapping";

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";
export type AlignTarget = "selection" | "page" | "key";
export type DistributeMode = "centers" | "edges" | "gap";
export interface Offset { dx: number; dy: number }

/** Moves smaller than this make no change and no history step. */
export const LAYOUT_EPSILON = 1e-6;

export function unionBox(boxes: readonly Box[]): Box {
  const left = Math.min(...boxes.map(box => box.left)), top = Math.min(...boxes.map(box => box.top));
  const right = Math.max(...boxes.map(box => box.left + box.width)), bottom = Math.max(...boxes.map(box => box.top + box.height));
  return { left, top, width: right - left, height: bottom - top };
}

/** Offsets that align every box to `reference` (the selection, the page or the key object's box). */
export function alignOffsets(boxes: readonly Box[], mode: AlignMode, reference: Box): Offset[] {
  return boxes.map(box => {
    switch (mode) {
      case "left": return { dx: reference.left - box.left, dy: 0 };
      case "right": return { dx: reference.left + reference.width - (box.left + box.width), dy: 0 };
      case "center": return { dx: reference.left + reference.width / 2 - (box.left + box.width / 2), dy: 0 };
      case "top": return { dx: 0, dy: reference.top - box.top };
      case "bottom": return { dx: 0, dy: reference.top + reference.height - (box.top + box.height) };
      default: return { dx: 0, dy: reference.top + reference.height / 2 - (box.top + box.height / 2) };
    }
  });
}

/**
 * Offsets that distribute boxes along an axis: equal centre spacing or equal gaps between the outer
 * boxes (both need three boxes), or a fixed `gap` (two or more), which keeps the `anchor` box (the key
 * object, otherwise the first by position) in place. Returns offsets in input order.
 */
export function distributeOffsets(boxes: readonly Box[], axis: "horizontal" | "vertical", mode: DistributeMode,
  options: { gap?: number; anchor?: number } = {}): Offset[] {
  const start = (box: Box) => axis === "horizontal" ? box.left : box.top;
  const size = (box: Box) => axis === "horizontal" ? box.width : box.height;
  const positions = boxes.map(start);
  const order = boxes.map((_, index) => index).sort((left, right) =>
    mode === "centers" ? start(boxes[left]!) + size(boxes[left]!) / 2 - (start(boxes[right]!) + size(boxes[right]!) / 2)
      : start(boxes[left]!) - start(boxes[right]!));
  const next = [...positions];
  if (mode === "gap") {
    const gap = options.gap ?? 0;
    const anchor = options.anchor !== undefined && options.anchor >= 0 && options.anchor < boxes.length ? order.indexOf(options.anchor) : 0;
    for (let index = anchor + 1; index < order.length; index++) {
      const previous = order[index - 1]!;
      next[order[index]!] = next[previous]! + size(boxes[previous]!) + gap;
    }
    for (let index = anchor - 1; index >= 0; index--) {
      const following = order[index + 1]!, current = order[index]!;
      next[current] = next[following]! - gap - size(boxes[current]!);
    }
  } else if (order.length >= 3) {
    const first = boxes[order[0]!]!, last = boxes[order.at(-1)!]!;
    if (mode === "centers") {
      const from = start(first) + size(first) / 2, to = start(last) + size(last) / 2;
      order.forEach((boxIndex, index) => { next[boxIndex] = from + (to - from) * index / (order.length - 1) - size(boxes[boxIndex]!) / 2; });
    } else {
      const total = order.reduce((sum, boxIndex) => sum + size(boxes[boxIndex]!), 0);
      const gap = (start(last) + size(last) - start(first) - total) / (order.length - 1);
      let cursor = start(first);
      for (const boxIndex of order) { next[boxIndex] = cursor; cursor += size(boxes[boxIndex]!) + gap; }
    }
  }
  return next.map((value, index) => axis === "horizontal"
    ? { dx: value - positions[index]!, dy: 0 } : { dx: 0, dy: value - positions[index]! });
}

export const isNoop = (offsets: readonly Offset[]) =>
  offsets.every(offset => Math.abs(offset.dx) < LAYOUT_EPSILON && Math.abs(offset.dy) < LAYOUT_EPSILON);
