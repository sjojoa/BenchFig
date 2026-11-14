import { uiText, translateText } from "../i18n/runtime";
import { product } from "../product";
import { AlertTriangle, Check } from "lucide-react";
import type { RefObject } from "react";
import type { SaveState } from "./types";
import { BrandGlyph } from "./Brand";
import type { PublicationCheck } from "../domain/licensing/attribution";
import type { SelectionSnapshot } from "../editor/FabricEditor";
import { artworkName } from '../i18n/assetNames';
import { useAssetNames } from '../i18n/useAssetNames';

interface EditorStatusProps {
  saveState: SaveState;
  selection: SelectionSnapshot | null;
  selectionAssetId?: string;
  publication: PublicationCheck;
  labels: {
    saving: string;
    saveFailed: string;
    savedLocally: string;
  };
  onOpenLicensing: () => void;
  onHome: () => void;
  /** Receives the live drag and resize measurement, written directly while a gesture runs. */
  readoutRef: RefObject<HTMLSpanElement | null>;
  /** The translated name of the active colour-vision proof, or null for normal vision. */
  proofLabel: string | null;
  /** Another tab saves this figure; this one shows it read-only until it takes over. */
  readOnly: boolean;
  onTakeOver: () => void;
}

export function EditorStatus({
  saveState,
  selection,
  selectionAssetId,
  publication,
  labels,
  onOpenLicensing,
  onHome,
  readoutRef,
  proofLabel,
  readOnly,
  onTakeOver,
}: EditorStatusProps) {
  useAssetNames(Boolean(selectionAssetId));
  return (
    <>
      {readOnly && (
        <div className="read-only-banner" role="status">
          <span>{uiText("Read-only: this figure is open for editing in another tab.")}</span>
          <button type="button" className="button primary" onClick={onTakeOver}>{uiText("Edit here")}</button>
        </div>
      )}
      <footer className="statusbar">
        <span className="status-cell">
          <span className="cell-label" aria-hidden="true">{uiText("Status")}</span>
          <span className={`save-status status-${saveState}`} role="status">
            {saveState === "saving"
              ? labels.saving
              : saveState === "error"
                ? labels.saveFailed
                : labels.savedLocally}
          </span>
        </span>
        <span className="status-cell status-center">
          <span className="cell-label" aria-hidden="true">{uiText("Selection")}</span>
          <span className="status-value">
            {selection
              ? translateText('{{count}} selected · {{name}}', undefined, {count: selection.count, name: artworkName(selection.name, selectionAssetId)})
              : uiText("No selection")}
          </span>
          <span className="status-readout" ref={readoutRef} role="status" aria-live="polite" />
        </span>
        {proofLabel && <span className="status-cell status-proof" role="status">
          <span className="cell-label" aria-hidden="true">{uiText("Proof")}</span>
          <span>{proofLabel}</span>
        </span>}
        <button
          type="button"
          onClick={onOpenLicensing}
          className={`status-cell ${
            publication.ready ? "publication-ready" : "publication-warning"
          }`}
        >
          <span className="cell-label" aria-hidden="true">{uiText("Credits")}</span>
          {publication.ready ? <Check /> : <AlertTriangle />}
          <span>
            {publication.ready ? uiText("Credits complete") : uiText("Review licensing")}
          </span>
          <small>
            {publication.completeCount}/{publication.usedAssetCount}{' '}{uiText("with complete metadata")}</small>
        </button>
      </footer>
      <div className="mobile-message">
        <BrandGlyph />
        <h1>{product.displayName}</h1>
        <p>{uiText("The editor needs a wider screen. Use a tablet or desktop to compose figures; saved projects remain local to this browser.")}</p>
        <button type="button" className="button primary large" onClick={onHome}>{uiText("Back to home")}</button>
      </div>
    </>
  );
}
