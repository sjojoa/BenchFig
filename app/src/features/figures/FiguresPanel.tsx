import { useMemo, useRef, useState, type FormEvent } from "react";
import { FolderClock, FolderPlus, MoreHorizontal, Pencil, Search, Trash2, TriangleAlert, X } from "lucide-react";
import type { FigureSummary } from "../../domain/storage/figureLibrary";
import { folderOf, FOLDER_LIMITS, LIBRARY_FOLDER, type FolderState } from "../../domain/storage/figureFolders";
import { t, type Locale } from "../../i18n/messages";
import { intlLocale } from '../../i18n/registry';
import { uiText } from "../../i18n/runtime";

interface FiguresPanelProps {
  locale: Locale;
  /** Validated summaries, newest save first; null until the first listing returns. */
  figures: readonly FigureSummary[] | null;
  failed: boolean;
  currentId: string;
  folders: FolderState;
  /** PNG data URLs of the stored thumbnails, by figure ID. */
  thumbnails: ReadonlyMap<string, string>;
  /** Whether a copy of another figure may be inserted into the open one now. */
  canInsert: boolean;
  onOpen: (id: string) => void;
  onDelete: (figure: FigureSummary) => void;
  onInsert: (id: string) => void;
  onDuplicate: (id: string) => void;
  /** Files a figure in a folder, or makes it Unfiled with null. */
  onMove: (id: string, folder: string | null) => void;
  /** Resolves the new folder's ID, or null when it was not created. */
  onCreateFolder: (name: string) => Promise<string | null>;
  onRenameFolder: (id: string, name: string) => void;
  onDeleteFolder: (id: string) => void;
}

// Which figures the register shows: every figure, the Unfiled ones, or one folder's.
type View = "all" | "unfiled" | string;

/** The register of figures saved in this browser, by folder. Titles render as text only. */
export function FiguresPanel({
  locale,
  figures,
  failed,
  currentId,
  folders,
  thumbnails,
  canInsert,
  onOpen,
  onDelete,
  onInsert,
  onDuplicate,
  onMove,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}: FiguresPanelProps) {
  const savedOn = new Intl.DateTimeFormat(intlLocale(locale), {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  const [chosen, setChosen] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [form, setForm] = useState<{ mode: "create" | "rename"; name: string } | null>(null);
  // A folder create shows its folder and closes the form only while it is the last thing done here:
  // changing the view, opening, closing or editing the form, or submitting again supersedes it.
  const latest = useRef(0);
  const supersede = () => ++latest.current;
  // A folder deleted here or in another tab leaves the register on every figure.
  const view: View = chosen === "all" || chosen === "unfiled" || chosen === LIBRARY_FOLDER || folders.folders.some(folder => folder.id === chosen)
    ? chosen : "all";
  const userFolder = folders.folders.find(folder => folder.id === view) ?? null;
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const figure of figures ?? []) {
      const key = folderOf(folders, figure.id) ?? "unfiled";
      result.set(key, (result.get(key) ?? 0) + 1);
    }
    return result;
  }, [figures, folders]);
  const needle = query.trim().toLocaleLowerCase();
  const shown = (figures ?? []).filter(figure => (view === "all" || (folderOf(folders, figure.id) ?? "unfiled") === view) &&
    (!needle || figure.title.toLocaleLowerCase().includes(needle)));

  const submitFolder = (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    const name = form.name, current = supersede();
    if (form.mode === "rename" && userFolder) { onRenameFolder(userFolder.id, name); setForm(null); return; }
    void onCreateFolder(name).then(id => { if (id && latest.current === current) { setChosen(id); setForm(null); } });
  };
  const folderOptions = [
    { id: null, label: uiText("Unfiled") },
    { id: LIBRARY_FOLDER, label: uiText("Library") },
    ...folders.folders.map(folder => ({ id: folder.id, label: folder.name })),
  ];

  return (
    <div className="left-panel figures-panel">
      <div className="panel-heading">
        <h2>{t(locale, "savedFigures")}</h2>
      </div>
      <p className="figures-note">{t(locale, "savedFiguresNote")}</p>
      <div className="figure-folders">
        <label className="figure-folder-pick">
          <span>{uiText("Folder")}</span>
          <select value={view} onChange={event => { supersede(); setChosen(event.target.value); setExpanded(null); setForm(null); }}>
            <option value="all">{`${uiText("All figures")} (${figures?.length ?? 0})`}</option>
            <option value="unfiled">{`${uiText("Unfiled")} (${counts.get("unfiled") ?? 0})`}</option>
            <option value={LIBRARY_FOLDER}>{`${uiText("Library")} (${counts.get(LIBRARY_FOLDER) ?? 0})`}</option>
            {folders.folders.map(folder => (
              <option key={folder.id} value={folder.id}>{`${folder.name} (${counts.get(folder.id) ?? 0})`}</option>
            ))}
          </select>
        </label>
        <button type="button" className="icon-button" aria-label={uiText("New folder")} title={uiText("New folder")}
          disabled={folders.folders.length >= FOLDER_LIMITS.folders}
          onClick={() => { supersede(); setForm({ mode: "create", name: "" }); }}>
          <FolderPlus aria-hidden="true" />
        </button>
        {userFolder && (
          <>
            <button type="button" className="icon-button" aria-label={uiText("Rename folder")} title={uiText("Rename folder")}
              onClick={() => { supersede(); setForm({ mode: "rename", name: userFolder.name }); }}>
              <Pencil aria-hidden="true" />
            </button>
            <button type="button" className="icon-button" aria-label={uiText("Delete folder")} title={uiText("Delete folder")}
              onClick={() => { supersede(); onDeleteFolder(userFolder.id); setChosen("all"); setForm(null); }}>
              <Trash2 aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      {form && (
        <form className="folder-form" onSubmit={submitFolder}
          onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); supersede(); setForm(null); } }}>
          <label>
            <span>{uiText("Folder name")}</span>
            <input autoFocus required maxLength={FOLDER_LIMITS.name} value={form.name}
              onChange={event => { supersede(); setForm({ ...form, name: event.target.value }); }} />
          </label>
          <div className="folder-form-actions">
            <button type="submit" className="button primary" disabled={!form.name.trim()}>
              {uiText(form.mode === "create" ? "Create" : "Rename")}
            </button>
            <button type="button" className="button quiet" onClick={() => { supersede(); setForm(null); }}>{uiText("Cancel")}</button>
          </div>
        </form>
      )}
      {figures && figures.length > 0 && (
        <div className="search-control">
          <Search aria-hidden="true" />
          <input type="search" value={query} aria-label={uiText("Search saved figures")} placeholder={uiText("Search saved figures")}
            onChange={event => setQuery(event.target.value)} />
          {query && (
            <button type="button" className="icon-button" aria-label={uiText("Clear search")} onClick={() => setQuery("")}>
              <X aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {failed ? (
        <div className="figures-state">
          <span className="empty-state-icon">
            <TriangleAlert aria-hidden="true" />
          </span>
          <p>{t(locale, "savedFiguresFailed")}</p>
        </div>
      ) : figures?.length === 0 ? (
        <div className="figures-state">
          <span className="empty-state-icon">
            <FolderClock aria-hidden="true" />
          </span>
          <p>{t(locale, "noSavedFigures")}</p>
        </div>
      ) : figures && !shown.length ? (
        <div className="figures-state">
          <span className="empty-state-icon">
            <FolderClock aria-hidden="true" />
          </span>
          <p>{needle ? uiText("No saved figure matches this search.")
            : view === LIBRARY_FOLDER ? uiText("Select objects and choose Save selection to Library to keep them here.")
            : uiText("This folder is empty.")}</p>
        </div>
      ) : figures ? (
        <ul className="figure-list">
          {shown.map((figure, index) => {
            const current = figure.id === currentId;
            const open = expanded === figure.id;
            const folder = folderOf(folders, figure.id);
            const thumbnail = thumbnails.get(figure.id);
            return (
              <li key={figure.id} className={current ? "is-current" : undefined}>
                <button
                  type="button"
                  className="figure-row-open"
                  aria-current={current ? "true" : undefined}
                  onClick={() => {
                    if (!current) onOpen(figure.id);
                  }}
                >
                  {thumbnail
                    ? <img className="figure-thumbnail figure-thumbnail-image" src={thumbnail} alt="" />
                    : <span className="figure-thumbnail" aria-hidden="true" />}
                  <span className="figure-row-copy">
                    <strong>{figure.title}</strong>
                    <small>{`${figure.width} × ${figure.height} px`}</small>
                    <time dateTime={figure.savedAt}>
                      {savedOn.format(new Date(figure.savedAt))}
                    </time>
                  </span>
                  {current && (
                    <span className="figure-open-label">
                      {t(locale, "openFigure")}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="figure-row-more"
                  aria-expanded={open}
                  aria-controls={`figure-actions-${index}`}
                  aria-label={uiText("More actions for {{title}}", { title: figure.title })}
                  title={uiText("More actions")}
                  onClick={() => setExpanded(open ? null : figure.id)}
                >
                  <MoreHorizontal aria-hidden="true" />
                </button>
                {!current && (
                  <button
                    type="button"
                    className="figure-row-delete"
                    aria-label={`${t(locale, "deleteSavedFigure")}: ${figure.title}`}
                    title={t(locale, "deleteSavedFigure")}
                    onClick={() => onDelete(figure)}
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                )}
                {open && (
                  <div className="figure-row-actions" id={`figure-actions-${index}`}>
                    {!current && (
                      <button type="button" className="button" disabled={!canInsert}
                        onClick={() => { setExpanded(null); onInsert(figure.id); }}>
                        {uiText("Insert into open figure")}
                      </button>
                    )}
                    <button type="button" className="button" onClick={() => { setExpanded(null); onDuplicate(figure.id); }}>
                      {uiText("Duplicate")}
                    </button>
                    <label className="figure-row-folder">
                      <span>{uiText("Folder")}</span>
                      <select value={folder ?? ""} aria-label={uiText("Folder of {{title}}", { title: figure.title })}
                        onChange={event => onMove(figure.id, event.target.value || null)}>
                        {folderOptions.map(option => (
                          <option key={option.id ?? ""} value={option.id ?? ""}>{option.label}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
