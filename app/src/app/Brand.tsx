import { uiText } from "../i18n/runtime";
import { product } from "../product";
interface BrandProps {
  compact?: boolean;
}

/** The BenchFig mark: a pipette tip finishing a cell outline (simplified app icon). */
export function BrandGlyph() {
  return (
    <svg className="brand-glyph" viewBox="0 0 120 120" aria-hidden="true">
      <rect width="120" height="120" rx="26" fill="#0F3D4C" />
      <path d="M54.4 93.9A20 20 0 1 1 52 74" fill="none" stroke="#5FD3C6" strokeWidth="8" strokeLinecap="round" />
      <circle cx="32" cy="89" r="8" fill="#5FD3C6" fillOpacity=".6" />
      <g transform="translate(52 74) rotate(35) scale(.7)">
        <polygon points="-2,0 2,0 6,-48 -6,-48" fill="#F4F7F6" />
        <rect x="-10" y="-94" width="20" height="40" rx="4" fill="#F4F7F6" />
        <rect x="-8" y="-111" width="16" height="12" rx="3" fill="#F4B860" />
      </g>
    </svg>
  );
}

export function Brand({ compact = false }: BrandProps) {
  return (
    <div className={`brand-mark${compact ? " is-compact" : ""}`} aria-label={product.displayName}>
      <BrandGlyph />
      <strong>
        {product.displayName}
      </strong>
      {!compact && <span className="version">{uiText("Rev")}{product.version}</span>}
    </div>
  );
}
