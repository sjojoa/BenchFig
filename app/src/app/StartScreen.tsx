import { uiText, translateText, currentLocale } from "../i18n/runtime";
import { LanguagePicker, useLocale } from "../i18n/LanguageProvider";
import { intlLocale } from "../i18n/registry";
import { product } from "../product";
import {
  ArrowRight,
  Check,
  FilePlus2,
  FolderOpen,
  Github,
  Settings,
  Trash2,
} from "lucide-react";
import type { RecentProject } from "../domain/storage/projectStorage";
import type { FigureTemplateId } from "../domain/templates/templates";
import { FIGURE_TEMPLATES } from "../domain/templates/templates";
import { Brand } from "./Brand";

interface StartScreenProps {
  autosave: RecentProject["project"] | null;
  recent: RecentProject[];
  onNew: () => void;
  onOpen: () => void;
  onContinue: () => void;
  onOpenRecent: (project: RecentProject["project"]) => void;
  onRemoveRecent: (projectId: string) => void;
  onCreateTemplate: (templateId: FigureTemplateId) => void;
  onSettings: () => void;
}

const SHEET_COLUMNS = ["1", "2", "3", "4", "5", "6"];
const SHEET_ROWS = ["A", "B", "C", "D"];

function projectDimensions(project: RecentProject["project"]) {
  return `${project.document.width} × ${project.document.height} px · ${translateText('objectCount', currentLocale(), {count: project.objects.length})}`;
}

export function StartScreen({
  autosave,
  recent,
  onNew,
  onOpen,
  onContinue,
  onOpenRecent,
  onRemoveRecent,
  onCreateTemplate,
  onSettings,
}: StartScreenProps) {
  const locale = useLocale();
  return (
    <main className="start-screen">
      <header className="start-header">
        <Brand />
        <div className="start-header-actions">
          <LanguagePicker />
          <a
            className="button quiet"
            href="https://github.com/GPTchatly/DrawPlotia"
            target="_blank"
            rel="noreferrer"
          >
            <Github />{uiText("Source code")}</a>
          <button className="button quiet" type="button" onClick={onSettings}>
            <Settings />{uiText("Settings")}</button>
        </div>
      </header>

      <div className="start-content">
        {window.location.origin === product.siteOrigin && <p className="settings-info-banner">{uiText("Used the previous website? Your saved figures stay in that browser's storage.")}{" "}<a href={product.legacySiteOrigin + "/"}>{uiText("Open the previous website")}</a>
          {" "}{uiText("to save portable project files, then open them here.")}</p>}
        <div className="sheet-frame">
          <ol className="sheet-zones is-columns" aria-hidden="true">
            {SHEET_COLUMNS.map((zone) => (
              <li key={zone}>{zone}</li>
            ))}
          </ol>
          <ol className="sheet-zones is-rows" aria-hidden="true">
            {SHEET_ROWS.map((zone) => (
              <li key={zone}>{zone}</li>
            ))}
          </ol>

          <div className="start-hero-layout">
            <section className="start-intro" aria-labelledby="start-title">
              <h1 id="start-title">{uiText("Create an editable scientific figure")}</h1>
              <p>{uiText("Build clear vector figures with reusable scientific assets. Keep provenance attached and export locally—without an account.")}</p>
              <div className="start-actions">
                <button
                  className="button primary large"
                  type="button"
                  onClick={onNew}
                >
                  <FilePlus2 />{uiText("New figure")}</button>
                <button
                  className="button large"
                  type="button"
                  onClick={onOpen}
                >
                  <FolderOpen />{uiText("Open project")}</button>
              </div>
              <ul className="start-trust-line">
                <li>
                  <Check aria-hidden="true" />{uiText("Local-first")}</li>
                <li>
                  <Check aria-hidden="true" />{uiText("Local file export")}</li>
                <li>
                  <Check aria-hidden="true" />{uiText("No telemetry")}</li>
              </ul>
            </section>

            <aside className="start-companion" aria-labelledby="companion-title">
              {autosave ? (
                <>
                  <h2 id="companion-title">{uiText("Continue your work")}</h2>
                  <button
                    className="continue-card"
                    type="button"
                    onClick={onContinue}
                  >
                    <span className="recent-thumbnail" aria-hidden="true" />
                    <span>
                      <strong>{autosave.metadata.title}</strong>
                      <small>{projectDimensions(autosave)}</small>
                      <span>{uiText("Saved locally")}</span>
                    </span>
                    <ArrowRight aria-hidden="true" />
                  </button>
                </>
              ) : (
                <>
                  <h2 id="companion-title">{uiText("Your first figure")}</h2>
                  <ol className="start-steps">
                    <li>
                      <strong>{uiText("Choose a starting point")}</strong>
                      <small>{uiText("Blank canvas or editable template")}</small>
                    </li>
                    <li>
                      <strong>{uiText("Find scientific assets")}</strong>
                      <small>{uiText("Use scientific shapes or import a local SVG")}</small>
                    </li>
                    <li>
                      <strong>{uiText("Export with confidence")}</strong>
                      <small>{uiText("SVG, PNG, and attribution report")}</small>
                    </li>
                  </ol>
                </>
              )}
            </aside>
          </div>

          <section className="start-section" aria-labelledby="templates-title">
            <div className="section-heading">
              <h2 id="templates-title">{uiText("Figure templates")}</h2>
              <span>{uiText("Fully editable")}</span>
            </div>
            <div className="start-template-grid">
              {FIGURE_TEMPLATES.map((template) => (
                <button
                  className="start-template"
                  type="button"
                  onClick={() => onCreateTemplate(template.id)}
                  key={template.id}
                >
                  <span className="start-template-sheet" aria-hidden="true">
                    <span
                      className={`start-template-preview template-${template.preview}`}
                      style={{
                        aspectRatio: `${template.width}/${template.height}`,
                      }}
                    >
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  </span>
                  <strong>{translateText(template.title)}</strong>
                  <small>{translateText(template.description)}</small>
                </button>
              ))}
            </div>
          </section>

          <section
            className="start-section recent-section"
            aria-labelledby="recent-title"
          >
            <div className="section-heading">
              <h2 id="recent-title">{uiText("Recent projects")}</h2>
              <span>{uiText("Stored only on this device")}</span>
            </div>
            {recent.length === 0 ? (
              <div className="empty-state">
                <span className="empty-state-icon">
                  <FolderOpen aria-hidden="true" />
                </span>
                <div>
                  <strong>{uiText("No recent projects yet")}</strong>
                  <p>{uiText("Create a figure or open a project to see it here.")}</p>
                </div>
                <button className="button quiet" type="button" onClick={onNew}>{uiText("Create your first figure")}<ArrowRight />
                </button>
              </div>
            ) : (
              <ul className="recent-list">
                {recent.map(({ project, lastOpenedAt }) => (
                  <li key={project.metadata.id}>
                    <button type="button" onClick={() => onOpenRecent(project)}>
                      <span className="recent-thumbnail" aria-hidden="true" />
                      <span>
                        <strong>{project.metadata.title}</strong>
                        <small>{projectDimensions(project)}</small>
                      </span>
                      <time dateTime={lastOpenedAt}>
                        {new Intl.DateTimeFormat(intlLocale(locale), {
                          month: "short",
                          day: "numeric",
                        }).format(new Date(lastOpenedAt))}
                      </time>
                    </button>
                    <button
                      className="recent-remove"
                      type="button"
                      aria-label={uiText('Remove {{title}} from recent projects', {title: project.metadata.title})}
                      title={uiText("Remove from recent projects")}
                      onClick={() => onRemoveRecent(project.metadata.id)}
                    >
                      <Trash2 />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <dl className="sheet-title-block" aria-label={uiText('About {{product}}', {product: product.displayName})}>
            <div className="is-title">
              <dt>{uiText("Drawn with")}</dt>
              <dd>{product.displayName}</dd>
            </div>
            <div>
              <dt>{uiText("Rev")}</dt>
              <dd>0.1.0</dd>
            </div>
            <div>
              <dt>{uiText("Exports")}</dt>
              <dd>{uiText("SVG · PNG · PDF")}</dd>
            </div>
            <div>
              <dt>{uiText("Files")}</dt>
              <dd>{uiText("This device only")}</dd>
            </div>
            <div>
              <dt>{uiText("Code")}</dt>
              <dd>Apache-2.0</dd>
            </div>
          </dl>
        </div>
      </div>
    </main>
  );
}
