import type { PathBrushKind } from "../../domain/scientific/elements";

export const BRUSH_LABELS: Record<PathBrushKind, string> = {
  membrane: "Membrane brush",
  "membrane-simple": "Simple membrane brush",
  dna: "DNA brush",
  actin: "Actin filament brush",
  microtubule: "Microtubule brush",
  epithelium: "Cell layer brush",
  beads: "Beaded line brush",
  dashes: "Dashed line brush",
};

/** A small picture of what each brush draws, along a gentle curve. */
export function BrushIcon({ kind }: { kind: PathBrushKind }) {
  const xs = [3, 7.5, 12, 16.5, 21];
  const props = { viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": true, fill: "none", strokeLinecap: "round" as const };
  switch (kind) {
    case "membrane":
    case "membrane-simple":
      return <svg {...props}>{xs.map(x => <g key={x}>
        <circle cx={x} cy={5} r={2} fill="#B9503F" /><circle cx={x} cy={19} r={2} fill="#B9503F" />
        {kind === "membrane" ? <path d={`M${x - 0.8} 7.5 L${x - 1.4} 11 M${x + 0.8} 7.5 L${x + 1.4} 11 M${x - 0.8} 16.5 L${x - 1.4} 13 M${x + 0.8} 16.5 L${x + 1.4} 13`} stroke="#B5577F" strokeWidth={0.9} />
          : <path d={`M${x} 7.5 V11 M${x} 13 V16.5`} stroke="#35545a" strokeWidth={1} />}
      </g>)}</svg>;
    case "dna":
      return <svg {...props}>
        <path d="M2 12 C5 4, 7 4, 9.5 12 S14 20, 17 12 S21 4, 23 9" stroke="#0072B2" strokeWidth={1.8} />
        <path d="M2 12 C5 20, 7 20, 9.5 12 S14 4, 17 12 S21 20, 23 15" stroke="#D55E00" strokeWidth={1.8} />
        <path d="M5.5 7.5 V16.5 M13.5 7.5 V16.5 M20 7 V17" stroke="#9AA5AB" strokeWidth={1} />
      </svg>;
    case "actin":
      return <svg {...props}>{[3, 7, 11, 15, 19].map((x, i) => <g key={x}>
        <circle cx={x} cy={10} r={2.3} fill="#9CCC65" stroke="#558B2F" strokeWidth={0.7} />
        {i < 4 && <circle cx={x + 2} cy={14} r={2.3} fill="#9CCC65" stroke="#558B2F" strokeWidth={0.7} />}
      </g>)}</svg>;
    case "microtubule":
      return <svg {...props}>{[3, 7, 11, 15, 19].map((x, i) => [6, 10, 14, 18].map(y =>
        <ellipse key={x + "-" + y} cx={x + 1} cy={y} rx={1.9} ry={1.7} fill={i % 2 ? "#B2DFDB" : "#4DB6AC"} stroke="#00796B" strokeWidth={0.5} />))}</svg>;
    case "epithelium":
      return <svg {...props}>{[1.5, 8.5, 15.5].map(x => <g key={x}>
        <rect x={x} y={5} width={7} height={14} rx={1.5} fill="#FBE3E0" stroke="#C98B86" strokeWidth={0.8} />
        <ellipse cx={x + 3.5} cy={13} rx={2} ry={2.4} fill="#9C6FB6" />
      </g>)}</svg>;
    case "beads":
      return <svg {...props}>{xs.map((x, i) => <circle key={x} cx={x} cy={12 + (i % 2 ? -2 : 2) * 0.6} r={2.2} fill="#78909C" stroke="#455A64" strokeWidth={0.7} />)}</svg>;
    case "dashes":
      return <svg {...props}><path d="M2 14 L6 12.5 M9 11.5 L13 10.8 M16 10.8 L20 11.5" stroke="#455A64" strokeWidth={2} /></svg>;
  }
}
