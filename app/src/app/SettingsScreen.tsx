import { uiText, translateText } from "../i18n/runtime";
import { LanguagePicker } from "../i18n/LanguageProvider";
import { currentLocale } from '../i18n/runtime';
import { localePath } from '../i18n/registry';
import { product } from "../product";
import {
  Accessibility,
  ArrowLeft,
  ExternalLink,
  FileClock,
  FileText,
  Grid3X3,
  ImageDown,
  Info,
  Laptop,
  Moon,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  WifiOff,
} from "lucide-react";
import { useState } from "react";
import { ToggleSwitch } from "../components/ui/ToggleSwitch";
import type {
  AppPreferences,
  DensityPreference,
  ThemePreference,
} from "../domain/preferences/preferences";
import { DOCUMENT_PRESETS } from "../domain/project/factory";
import { Brand } from "./Brand";

type SettingsSection =
  | "general"
  | "appearance"
  | "editor"
  | "documents"
  | "export"
  | "files"
  | "accessibility"
  | "privacy"
  | "about";

interface SettingsScreenProps {
  initialSection?: SettingsSection;
  preferences: AppPreferences;
  recentCount: number;
  onBack: () => void;
  onPreferencesChange: (updates: Partial<AppPreferences>) => void;
  onClearRecent: () => void;
}

const sections: Array<{
  id: SettingsSection;
  label: string;
  icon: typeof SlidersHorizontal;
}> = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "editor", label: "Editor", icon: Grid3X3 },
  { id: "documents", label: "Documents", icon: FileText },
  { id: "export", label: "Export", icon: ImageDown },
  { id: "files", label: "Files", icon: FileClock },
  { id: "accessibility", label: "Accessibility", icon: Accessibility },
  { id: "privacy", label: "Privacy", icon: ShieldCheck },
  { id: "about", label: "About", icon: Info },
];

const sectionCopy: Record<SettingsSection, { title: string; detail: string }> =
  {
    general: {
      title: "General",
      detail:
        'Choose how {{product}} starts and how much recent work appears.',
    },
    appearance: {
      title: "Appearance",
      detail: "Adjust the interface without changing exported figures.",
    },
    editor: {
      title: "Editor",
      detail: "Set practical defaults for new figure workspaces.",
    },
    documents: {
      title: "Documents",
      detail: "Choose the starting size for a new blank figure.",
    },
    export: {
      title: "Export",
      detail: "Set the default scale used for PNG output.",
    },
    files: {
      title: "Files",
      detail: "Review local autosave and recent-project behavior.",
    },
    accessibility: {
      title: "Accessibility",
      detail:
        "Reduce non-essential movement while keeping state changes clear.",
    },
    privacy: {
      title: "Privacy",
      detail: "Understand where your work lives and when the network is used.",
    },
    about: {
      title: "About",
      detail: "Version, project links, licences, and support resources.",
    },
  };

const themeOptions: Array<{
  id: ThemePreference;
  label: string;
  icon: typeof Sun;
}> = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "System", icon: Laptop },
];

export function SettingsScreen({
  initialSection = "general",
  preferences,
  recentCount,
  onBack,
  onPreferencesChange,
  onClearRecent,
}: SettingsScreenProps) {
  const [activeSection, setActiveSection] =
    useState<SettingsSection>(initialSection);
  const copy = sectionCopy[activeSection];

  return (
    <main className="settings-screen">
      <header className="start-header">
        <Brand />
        <LanguagePicker />
        <button className="button quiet" type="button" onClick={onBack}>
          <ArrowLeft />{translateText('Back to {{product}}', undefined, {product: product.displayName})}
        </button>
      </header>

      <div className="settings-layout">
        <aside className="settings-sidebar">
          <div className="settings-sidebar-heading">
            <h1>{uiText("Settings")}</h1>
          </div>
          <nav aria-label={uiText("Settings sections")}>
            {sections.map(({ id, label, icon: Icon }) => (
              <button
                type="button"
                className={activeSection === id ? "is-active" : undefined}
                aria-current={activeSection === id ? "page" : undefined}
                onClick={() => setActiveSection(id)}
                key={id}
              >
                <Icon aria-hidden="true" />
                {translateText(label)}
              </button>
            ))}
          </nav>
          <p className="settings-local-note">
            <ShieldCheck aria-hidden="true" />{uiText("Preferences stay on this device.")}</p>
        </aside>

        <div className="settings-content">
          <header className="settings-page-heading">
            <h2>{translateText(copy.title)}</h2>
            <p>{translateText(copy.detail, undefined, {product: product.displayName})}</p>
          </header>

          {activeSection === "general" && (
            <section aria-labelledby="general-behavior-title">
              <h3 id="general-behavior-title">{uiText("Startup and recents")}</h3>
              <label className="settings-row">
                <span>
                  <strong>{translateText('When {{product}} starts', undefined, {product: product.displayName})}</strong>
                  <small>{uiText("Home is safest; reopen returns to local autosave.")}</small>
                </span>
                <select
                  value={preferences.startup}
                  onChange={(event) =>
                    onPreferencesChange({
                      startup: event.currentTarget
                        .value as AppPreferences["startup"],
                    })
                  }
                >
                  <option value="home">{uiText("Show Home")}</option>
                  <option value="reopen">{uiText("Reopen previous figure")}</option>
                </select>
              </label>
              <label className="settings-row">
                <span>
                  <strong>{uiText("Recent projects shown")}</strong>
                  <small>{uiText("Between 3 and 8 local projects.")}</small>
                </span>
                <input
                  type="number"
                  min="3"
                  max="8"
                  value={preferences.recentProjectCount}
                  onChange={(event) => {
                    const next = event.currentTarget.valueAsNumber;
                    if (Number.isInteger(next) && next >= 3 && next <= 8)
                      onPreferencesChange({ recentProjectCount: next });
                  }}
                />
              </label>
            </section>
          )}

          {activeSection === "appearance" && (
            <section aria-labelledby="appearance-title">
              <h3 id="appearance-title">{uiText("Interface")}</h3>
              <div className="settings-choice">
                <div>
                  <strong>{uiText("Theme")}</strong>
                  <small>{uiText("System follows your operating-system preference.")}</small>
                </div>
                <div className="theme-picker" role="group" aria-label={uiText("Theme")}>
                  {themeOptions.map(({ id, label, icon: Icon }) => (
                    <button
                      type="button"
                      aria-pressed={preferences.theme === id}
                      onClick={() => onPreferencesChange({ theme: id })}
                      key={id}
                    >
                      <Icon aria-hidden="true" />
                      {translateText(label)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-row">
                <span>
                  <strong>{uiText("Interface density")}</strong>
                  <small>{uiText("Compact reduces spacing while preserving targets.")}</small>
                </span>
                <div
                  className="segmented-control"
                  role="group"
                  aria-label={uiText("Interface density")}
                >
                  {(["comfortable", "compact"] as DensityPreference[]).map(
                    (density) => (
                      <button
                        type="button"
                        aria-pressed={preferences.density === density}
                        onClick={() => onPreferencesChange({ density })}
                        key={density}
                      >
                        {density === "comfortable" ? uiText("Comfortable") : uiText("Compact")}
                      </button>
                    ),
                  )}
                </div>
              </div>
            </section>
          )}

          {activeSection === "editor" && (
            <section aria-labelledby="editor-grid-title">
              <h3 id="editor-grid-title">{uiText("Grid and snapping")}</h3>
              <label className="settings-row">
                <span>
                  <strong>{uiText("Grid size")}</strong>
                  <small>{uiText("Spacing used by grid snapping in new figures.")}</small>
                </span>
                <span className="number-control">
                  <input
                    aria-label={uiText("Default grid size")}
                    type="number"
                    min="2"
                    max="200"
                    value={preferences.gridSize}
                    onChange={(event) => {
                      const next = event.currentTarget.valueAsNumber;
                      if (Number.isInteger(next) && next >= 2 && next <= 200)
                        onPreferencesChange({ gridSize: next });
                    }}
                  />
                  <small>px</small>
                </span>
              </label>
              <div className="settings-row">
                <span>
                  <strong>{uiText("Snap to grid")}</strong>
                  <small>{uiText("Align moved objects to grid intersections.")}</small>
                </span>
                <ToggleSwitch
                  checked={preferences.snapToGrid}
                  label={uiText("Snap to grid by default")}
                  onChange={(snapToGrid) => onPreferencesChange({ snapToGrid })}
                />
              </div>
              {([
                ["smartGuides", "Smart guides", "Snap to page and object edges and centres while dragging. Hold Ctrl or ⌘ to drag freely; the grid takes precedence."],
                ["spacingGuides", "Spacing guides", "Offer equal gaps between neighbouring objects."],
                ["measurementLabels", "Measurement labels", "Show distances and sizes next to guides while dragging."],
                ["scaleStrokes", "Scale strokes with objects", "Off keeps line weights constant when rectangles, ellipses and lines are resized."],
                ["confirmSplitRepeat", "Ask before splitting", "Warn before a repeat or brush drawing is split into separate objects."],
              ] as const).map(([key, title, detail]) => (
                <div className="settings-row" key={key}>
                  <span>
                    <strong>{uiText(title)}</strong>
                    <small>{uiText(detail)}</small>
                  </span>
                  <ToggleSwitch checked={preferences[key]} label={uiText(title)} onChange={(value) => onPreferencesChange({ [key]: value } as Partial<AppPreferences>)} />
                </div>
              ))}
              {([
                ["snapTolerancePx", "Snap distance", 2, 12, 1, "px"],
                ["nudgeIncrement", "Arrow-key nudge", 0.1, 100, 0.1, "px"],
              ] as const).map(([key, title, min, max, step, unit]) => (
                <label className="settings-row" key={key}>
                  <span><strong>{uiText(title)}</strong></span>
                  <span className="number-control">
                    <input aria-label={uiText(title)} type="number" min={min} max={max} step={step} value={preferences[key]}
                      onChange={(event) => {
                        const next = event.currentTarget.valueAsNumber;
                        if (Number.isFinite(next) && next >= min && next <= max && (key !== "snapTolerancePx" || Number.isInteger(next)))
                          onPreferencesChange({ [key]: next } as Partial<AppPreferences>);
                      }} />
                    <small>{unit}</small>
                  </span>
                </label>
              ))}
            </section>
          )}

          {activeSection === "documents" && (
            <section aria-labelledby="documents-title">
              <h3 id="documents-title">{uiText("New blank figures")}</h3>
              <label className="settings-row">
                <span>
                  <strong>{uiText("Default size")}</strong>
                  <small>{uiText("Preselected when you open New figure.")}</small>
                </span>
                <select
                  value={preferences.defaultPreset}
                  onChange={(event) =>
                    onPreferencesChange({
                      defaultPreset: event.currentTarget
                        .value as AppPreferences["defaultPreset"],
                    })
                  }
                >
                  {Object.entries(DOCUMENT_PRESETS).map(
                    ([id, { label, width, height }]) => (
                      <option value={id} key={id}>
                        {translateText(label)} · {width}×{height} px
                      </option>
                    ),
                  )}
                </select>
              </label>
              <p className="settings-footnote">{uiText("Custom dimensions remain available for every new figure. The current project format uses pixels and does not infer print units or DPI.")}</p>
            </section>
          )}

          {activeSection === "export" && (
            <section aria-labelledby="export-title">
              <h3 id="export-title">{uiText("PNG output")}</h3>
              <label className="settings-row">
                <span>
                  <strong>{uiText("Default PNG scale")}</strong>
                  <small>{uiText("Higher scales create larger raster images.")}</small>
                </span>
                <select
                  value={preferences.pngExportScale}
                  onChange={(event) =>
                    onPreferencesChange({
                      pngExportScale: Number(
                        event.currentTarget.value,
                      ) as AppPreferences["pngExportScale"],
                    })
                  }
                >
                  <option value={1}>1×</option>
                  <option value={2}>{uiText("2× — recommended")}</option>
                  <option value={3}>3×</option>
                  <option value={4}>4×</option>
                </select>
              </label>
              <p className="settings-footnote">{uiText("SVG export remains vector-first and is not affected by this setting.")}</p>
            </section>
          )}

          {activeSection === "files" && (
            <section aria-labelledby="files-title">
              <h3 id="files-title">{uiText("Local project history")}</h3>
              <div className="settings-info-banner">
                <FileClock aria-hidden="true" />
                <p>{translateText('Every edited figure is saved in this browser profile. Reopen or delete it in the Figures tab. Clearing recents does not delete saved figures. Export a {{product}} project for a portable backup.', undefined, {product: product.displayName})}</p>
              </div>
              <div className="settings-row">
                <span>
                  <strong>{uiText("Recent projects")}</strong>
                  <small>
                    {translateText('projectCount', undefined, {count: recentCount})}</small>
                </span>
                <button
                  className="button danger-outline"
                  type="button"
                  disabled={recentCount === 0}
                  onClick={onClearRecent}
                >
                  <Trash2 />{uiText("Clear recent list")}</button>
              </div>
            </section>
          )}

          {activeSection === "accessibility" && (
            <section aria-labelledby="accessibility-title">
              <h3 id="accessibility-title">{uiText("Motion")}</h3>
              <div className="settings-row">
                <span>
                  <strong>{uiText("Reduce motion")}</strong>
                  <small>{uiText("Removes non-essential transitions. Your operating-system preference is respected even when this is off.")}</small>
                </span>
                <ToggleSwitch
                  checked={preferences.reduceMotion}
                  label={uiText("Reduce interface motion")}
                  onChange={(reduceMotion) =>
                    onPreferencesChange({ reduceMotion })
                  }
                />
              </div>
            </section>
          )}

          {activeSection === "privacy" && (
            <section aria-labelledby="privacy-title">
              <h3 id="privacy-title">{uiText("Local-first by design")}</h3>
              <div className="privacy-points">
                <article>
                  <ShieldCheck aria-hidden="true" />
                  <div>
                    <strong>{uiText("No account required")}</strong>
                    <p>{uiText("Open, edit, save, and export without signing in.")}</p>
                  </div>
                </article>
                <article>
                  <Laptop aria-hidden="true" />
                  <div>
                    <strong>{uiText("Projects stay on-device")}</strong>
                    <p>{uiText("Nothing is uploaded unless you explicitly share an exported file.")}</p>
                  </div>
                </article>
                <article>
                  <WifiOff aria-hidden="true" />
                  <div>
                    <strong>{uiText("No telemetry")}</strong>
                    <p>
                      {translateText('{{product}} does not send usage or analytics events.', undefined, {product: product.displayName})}</p>
                  </div>
                </article>
              </div>
              <p className="settings-footnote">{uiText("Opening external documentation, source, or release links uses your browser and network. The artwork catalogue is awaiting review. Save a project file for a portable backup.")}</p>
            </section>
          )}

          {activeSection === "about" && (
            <section aria-labelledby="about-title">
              <div className="about-product">
                <Brand />
                <div>
                  <h3 id="about-title">{product.displayName} {product.version}</h3>
                  <p>{uiText("Adapted from OpenBioFigure v0.3.0. Includes an open-license asset pack, editable scientific tools and local export.")}</p>
                </div>
              </div>
              <div className="about-links">
                <a
                  href={localePath(currentLocale(), 'help')}
                  target="_blank"
                  rel="noreferrer"
                >{uiText("Documentation")}<ExternalLink />
                </a>
                <a
                  href="https://github.com/sjojoa/BenchFig"
                  target="_blank"
                  rel="noreferrer"
                >{uiText("Source code")}<ExternalLink />
                </a>
                <a
                  href="https://github.com/sjojoa/BenchFig/releases"
                  target="_blank"
                  rel="noreferrer"
                >{uiText("Releases")}<ExternalLink />
                </a>
                <a
                  href="https://github.com/sjojoa/BenchFig/issues/new/choose"
                  target="_blank"
                  rel="noreferrer"
                >{uiText("Report an issue")}<ExternalLink />
                </a>
                <a
                  href="https://github.com/sjojoa/BenchFig/security/policy"
                  target="_blank"
                  rel="noreferrer"
                >{uiText("Security policy")}<ExternalLink />
                </a>
                <a
                  href="/licenses/third-party.txt"
                  target="_blank"
                  rel="noreferrer"
                >{uiText("Third-party font licences")}<ExternalLink />
                </a>
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
