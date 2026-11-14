import { uiText, translateText } from "../../i18n/runtime";
import { LanguagePicker } from '../../i18n/LanguageProvider';
import { File, LayoutTemplate, X } from "lucide-react";
import { useRef, useState } from "react";
import {
  DOCUMENT_PRESETS,
  millimetresToPixels,
  PHYSICAL_PRESETS,
  type DocumentPreset,
  type PhysicalPreset,
} from "../../domain/project/factory";
import {
  FIGURE_TEMPLATES,
  type FigureTemplateId,
} from "../../domain/templates/templates";
import { FormField } from "../ui/FormField";
import { IconButton } from "../ui/IconButton";
import { useDialogBehavior } from "./useDialogBehavior";

interface NewDocumentDialogProps {
  initialPreset: Exclude<DocumentPreset, "custom">;
  onClose: () => void;
  onCreate: (preset: DocumentPreset, width: number, height: number, displayUnit?: "mm") => void;
  onCreateTemplate: (templateId: FigureTemplateId) => void;
}

const mm = (px: number) => (Math.round(px * 25.4 / 96 * 100) / 100).toFixed(2);

/**
 * Journal column sizes. The page is a whole number of CSS pixels (96 per inch), so the exact
 * millimetre size it will have is shown before it is created: 183 mm becomes 692 px, 183.09 mm.
 */
function PhysicalSizes({ onCreate }: { onCreate: NewDocumentDialogProps["onCreate"] }) {
  const [widthMm, setWidthMm] = useState(183);
  const [heightMm, setHeightMm] = useState(120);
  const valid = Number.isFinite(widthMm) && Number.isFinite(heightMm) && millimetresToPixels(widthMm) >= 100 && millimetresToPixels(heightMm) >= 100 &&
    millimetresToPixels(widthMm) <= 10_000 && millimetresToPixels(heightMm) <= 10_000;
  const preview = valid ? uiText("{{widthMm}} × {{heightMm}} mm becomes {{width}} × {{height}} px, exactly {{exactWidth}} × {{exactHeight}} mm.", {
    widthMm, heightMm, width: millimetresToPixels(widthMm), height: millimetresToPixels(heightMm),
    exactWidth: mm(millimetresToPixels(widthMm)), exactHeight: mm(millimetresToPixels(heightMm)) }) : uiText("Enter a size between 27 and 2645 mm.");
  return (
    <fieldset className="physical-sizes">
      <legend>{uiText("Journal sizes")}</legend>
      <div className="preset-grid">
        {(Object.entries(PHYSICAL_PRESETS) as [PhysicalPreset, (typeof PHYSICAL_PRESETS)[PhysicalPreset]][]).map(([id, item]) => {
          const width = millimetresToPixels(item.widthMm), height = millimetresToPixels(item.heightMm);
          return (
            <button type="button" className="preset-card" key={id}
              onClick={(event) => { if (event.detail < 2) onCreate("custom", width, height, "mm"); }}>
              <span className="preset-preview" style={{ aspectRatio: `${width}/${height}` }} />
              <strong>{translateText(item.label)}</strong>
              <small>{`${width} × ${height} px · ${mm(width)} × ${mm(height)} mm`}</small>
            </button>
          );
        })}
      </div>
      <div className="dialog-fields two-columns">
        <FormField label={uiText("Width (mm)")}>
          <input type="number" min="27" max="2645" step="0.1" value={widthMm} onChange={(event) => setWidthMm(event.currentTarget.valueAsNumber)} />
        </FormField>
        <FormField label={uiText("Height (mm)")}>
          <input type="number" min="27" max="2645" step="0.1" value={heightMm} onChange={(event) => setHeightMm(event.currentTarget.valueAsNumber)} />
        </FormField>
      </div>
      <p className="physical-preview" role="status">{preview}</p>
      <button type="button" className="button" disabled={!valid}
        onClick={() => onCreate("custom", millimetresToPixels(widthMm), millimetresToPixels(heightMm), "mm")}>{uiText("Create at this size")}</button>
    </fieldset>
  );
}

export function NewDocumentDialog({
  initialPreset,
  onClose,
  onCreate,
  onCreateTemplate,
}: NewDocumentDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  useDialogBehavior(dialogRef, onClose);
  const [mode, setMode] = useState<"blank" | "template">("blank");
  const [preset, setPreset] = useState<DocumentPreset>(initialPreset);
  const [width, setWidth] = useState<number>(
    DOCUMENT_PRESETS[initialPreset].width,
  );
  const [height, setHeight] = useState<number>(
    DOCUMENT_PRESETS[initialPreset].height,
  );
  const presetOptions: {
    id: DocumentPreset;
    label: string;
    width: number;
    height: number;
  }[] = [
    { id: "square", ...DOCUMENT_PRESETS.square },
    { id: "widescreen", ...DOCUMENT_PRESETS.widescreen },
    { id: "a4-portrait", ...DOCUMENT_PRESETS["a4-portrait"] },
    { id: "a4-landscape", ...DOCUMENT_PRESETS["a4-landscape"] },
    { id: "journal", ...DOCUMENT_PRESETS.journal },
    { id: "custom", label: "Custom", width, height },
  ];

  // A click opens the chosen format or template at once; the second click of a
  // double-click is ignored so it cannot open a second figure.
  const updatePreset = (next: DocumentPreset, clicks: number) => {
    setPreset(next);
    if (next !== "custom") {
      setWidth(DOCUMENT_PRESETS[next].width);
      setHeight(DOCUMENT_PRESETS[next].height);
      if (clicks < 2)
        onCreate(next, DOCUMENT_PRESETS[next].width, DOCUMENT_PRESETS[next].height);
    }
  };

  return (
    <div className="dialog-backdrop" role="presentation">
      <section
        ref={dialogRef}
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-document-title"
      >
        <div className="dialog-header">
          <LanguagePicker />
          <div>
            <h2 id="new-document-title">{uiText("Create a new figure")}</h2>
          </div>
          <IconButton label={uiText("Close dialog")} onClick={onClose}>
            <X />
          </IconButton>
        </div>
        <div
          className="new-document-modes"
          role="tablist"
          aria-label={uiText("Figure starting point")}
        >
          <button
            id="new-document-blank-tab"
            type="button"
            role="tab"
            aria-selected={mode === "blank"}
            aria-controls="new-document-blank-panel"
            onClick={() => setMode("blank")}
          >
            <File aria-hidden="true" />
            <span>
              <strong>{uiText("Blank figure")}</strong>
              <small>{uiText("Choose dimensions and begin freely")}</small>
            </span>
          </button>
          <button
            id="new-document-template-tab"
            type="button"
            role="tab"
            aria-selected={mode === "template"}
            aria-controls="new-document-template-panel"
            onClick={() => setMode("template")}
          >
            <LayoutTemplate aria-hidden="true" />
            <span>
              <strong>{uiText("Use a template")}</strong>
              <small>{uiText("Start with an editable composition")}</small>
            </span>
          </button>
        </div>

        {mode === "blank" ? (
          <div
            id="new-document-blank-panel"
            role="tabpanel"
            aria-labelledby="new-document-blank-tab"
            className="new-document-panel"
          >
            <div className="preset-grid">
              {presetOptions.map(({ id, ...item }) => (
                <button
                  type="button"
                  className={`preset-card${preset === id ? " is-selected" : ""}`}
                  onClick={(event) => updatePreset(id, event.detail)}
                  key={id}
                >
                  <span
                    className="preset-preview"
                    style={{ aspectRatio: `${item.width}/${item.height}` }}
                  />
                  <strong>{translateText(item.label)}</strong>
                  <small>
                    {id === "custom"
                      ? uiText("Set dimensions")
                      : `${item.width} × ${item.height} px`}
                  </small>
                </button>
              ))}
            </div>
            <div className="dialog-fields two-columns">
              <FormField label={uiText("Width (px)")}>
                <input
                  type="number"
                  min="100"
                  max="10000"
                  value={width}
                  onChange={(event) => {
                    setPreset("custom");
                    setWidth(event.currentTarget.valueAsNumber);
                  }}
                />
              </FormField>
              <FormField label={uiText("Height (px)")}>
                <input
                  type="number"
                  min="100"
                  max="10000"
                  value={height}
                  onChange={(event) => {
                    setPreset("custom");
                    setHeight(event.currentTarget.valueAsNumber);
                  }}
                />
              </FormField>
            </div>
            <PhysicalSizes onCreate={onCreate} />
          </div>
        ) : (
          <div
            id="new-document-template-panel"
            role="tabpanel"
            aria-labelledby="new-document-template-tab"
            className="new-document-panel template-choice-grid"
          >
            {FIGURE_TEMPLATES.map((template) => (
              <button
                type="button"
                className="template-choice"
                onClick={(event) => {
                  if (event.detail < 2) onCreateTemplate(template.id);
                }}
                key={template.id}
              >
                <span
                  className={`start-template-preview template-${template.preview}`}
                  style={{
                    aspectRatio: `${template.width}/${template.height}`,
                  }}
                  aria-hidden="true"
                >
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                <span>
                  <strong>{translateText(template.title)}</strong>
                  <small>{translateText(template.description)}</small>
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>{uiText("Cancel")}</button>
          {mode === "blank" && (
            <button
              type="button"
              className="button primary"
              onClick={() => onCreate(preset, width, height)}
              disabled={!width || !height}
            >{uiText("Create figure")}</button>
          )}
        </div>
      </section>
    </div>
  );
}
