/** CSS pixels per unit; the document unit is the CSS pixel at 96 per inch, as in SVG and PDF export. */
export const UNIT_PX = { px: 1, in: 96, mm: 96 / 25.4, cm: 96 / 2.54, pt: 96 / 72, pc: 16 } as const;
export type LengthUnit = keyof typeof UNIT_PX;

export const MAX_EXPRESSION_LENGTH = 64;
const MAX_DEPTH = 8;
const LIMIT = 1_000_000;
const UNIT = /^(px|in|mm|cm|pt|pc)/;

// A value with its dimension: 1 for a length, 0 for a plain number.
interface Value { value: number; length: 0 | 1 }

/**
 * Parses a length typed into a numeric field: numbers, + - * / and parentheses, with units bound to
 * the number they follow (`10mm+2`) or, after a space or a closing parenthesis at the end, to the
 * whole expression (`3.5 in`, `1080/2 px`). Plain numbers use `defaultUnit`. Returns CSS pixels, or
 * null for anything invalid, non-finite, dimensionally wrong or beyond ±1,000,000 px. The input is
 * read by a bounded recursive-descent parser; nothing is ever evaluated as code.
 */
export function parseLength(input: string, defaultUnit: LengthUnit = "px"): number | null {
  let source = input.trim().toLowerCase().replace(/,/g, ".");
  if (!source || source.length > MAX_EXPRESSION_LENGTH) return null;
  let unit: LengthUnit = defaultUnit;
  const trailing = /(?:\s|\))(px|in|mm|cm|pt|pc)$/.exec(source);
  if (trailing) {
    unit = trailing[1] as LengthUnit;
    source = source.slice(0, source.length - trailing[1]!.length).trim();
  }
  let index = 0;
  const skip = () => { while (source[index] === " ") index++; };
  const fail = (): never => { throw new RangeError("invalid length"); };
  const expression = (depth: number): Value => {
    if (depth > MAX_DEPTH) fail();
    let left = term(depth);
    for (skip(); source[index] === "+" || source[index] === "-"; skip()) {
      const operator = source[index++]!;
      const right = term(depth);
      const [a, b] = [asLength(left), asLength(right)];
      left = { value: operator === "+" ? a + b : a - b, length: 1 };
    }
    return left;
  };
  // Mixing a plain number with a length in a sum reads the number in the field's unit.
  const asLength = (value: Value) => value.length ? value.value : value.value * UNIT_PX[unit];
  const term = (depth: number): Value => {
    let left = factor(depth);
    for (skip(); source[index] === "*" || source[index] === "/"; skip()) {
      const operator = source[index++]!;
      const right = factor(depth);
      if (operator === "*") {
        if (left.length + right.length > 1) fail();
        left = { value: left.value * right.value, length: (left.length + right.length) as 0 | 1 };
      } else {
        if (right.value === 0 || right.length > left.length) fail();
        left = { value: left.value / right.value, length: (left.length - right.length) as 0 | 1 };
      }
    }
    return left;
  };
  const factor = (depth: number): Value => {
    skip();
    if (source[index] === "-" || source[index] === "+") {
      const sign = source[index++] === "-" ? -1 : 1;
      const inner = factor(depth + 1);
      return { value: sign * inner.value, length: inner.length };
    }
    if (source[index] === "(") {
      index++;
      const inner = expression(depth + 1);
      skip();
      if (source[index++] !== ")") fail();
      return inner;
    }
    const number = /^(\d+(?:\.\d*)?|\.\d+)/.exec(source.slice(index));
    if (!number) fail();
    index += number![0].length;
    const value = Number(number![0]);
    skip();
    const suffix = UNIT.exec(source.slice(index));
    if (suffix) {
      index += suffix[0].length;
      return { value: value * UNIT_PX[suffix[0] as LengthUnit], length: 1 };
    }
    return { value, length: 0 };
  };
  try {
    const result = expression(0);
    skip();
    if (index !== source.length) return null;
    const px = asLength(result);
    return Number.isFinite(px) && Math.abs(px) <= LIMIT ? px : null;
  } catch {
    return null;
  }
}

/** Parses a plain number expression (no units), such as an angle or a font size. */
export function parseNumber(input: string): number | null {
  if (/[a-z]/i.test(input)) return null;
  return parseLength(input, "px");
}

export function roundTo(value: number, digits = 2): number {
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Formats a pixel value in `unit` for display, with at most `digits` decimals. */
export function formatLength(px: number, unit: LengthUnit = "px", digits = 2): string {
  return String(roundTo(px / UNIT_PX[unit], digits));
}
