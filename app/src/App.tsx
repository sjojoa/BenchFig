import { uiText } from "./i18n/runtime";
import { product } from "./product";
import { useLocale } from './i18n/LanguageProvider';
import { prepareProjectPlots } from './domain/plots/prepare';
import { parseBoundedJson } from './domain/security/input';
import {
  type ChangeEvent,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { EditorStatus } from "./app/EditorStatus";
import { EditorToolbar } from "./app/EditorToolbar";
import { InspectorSidebar } from "./app/InspectorSidebar";
import { LeftSidebar, leftTabId, type LeftTab } from "./app/LeftSidebar";
import { ApplicationMenuBar } from "./app/ApplicationMenuBar";
import { SettingsScreen } from "./app/SettingsScreen";
import { StartScreen } from "./app/StartScreen";
import { WorkspaceCanvas } from "./app/WorkspaceCanvas";
import type { InspectorTab, PendingSvg, SaveState } from "./app/types";
import { seedProvider } from "./assets/provider";
import { NewDocumentDialog } from "./components/dialogs/NewDocumentDialog";
import {
  CommandPalette,
  type CommandAction,
} from "./components/dialogs/CommandPalette";
import { KeyboardShortcutsDialog } from "./components/dialogs/KeyboardShortcutsDialog";
import { SvgMetadataDialog } from "./components/dialogs/SvgMetadataDialog";
import { sanitizeImportedSvg, sanitizeSvg } from "./domain/assets/sanitize";
import { prepareImageFile, toStorableImage } from "./domain/media/images";
import { preparePdfPrint, openPdfPrintDialog } from "./domain/export/printPdf";
import { buildCreditsPackage } from "./domain/export/creditsPackage";
import { getLicensePolicy } from "./domain/licensing/licensePolicies";
import type { AssetMetadata } from "./domain/assets/schema";
import { DataPanel, datasetPlots } from './features/data/DataPanel';
import { ImportDataDialog } from './features/data/ImportDataDialog';
import { PlotWorkflow } from './features/plots/PlotWorkflow';
import type { DataSource, Dataset } from './domain/data/schema';
import type { PlotSpec } from './domain/plots/spec';
import type { ProjectObject } from './domain/project/schema';
import { dataText as d } from './i18n/messages';
import {
  assetLibraryChangeEvent,
  loadAssetLibraryState,
  recordRecentAsset,
  saveAssetLibraryState,
} from "./domain/assets/libraryState";
import {
  buildProjectJson,
  buildSvgExport,
  makeDownload,
  safeFileStem,
} from "./domain/export/exporters";
import {
  checkPublication,
  generateAttributions,
} from "./domain/licensing/attribution";
import { createProject } from "./domain/project/factory";
import { exportFileName, setPngResolution, withPhysicalSize } from "./domain/export/physical";
import { allPlots } from "./domain/project/semantic";
import { browserLockEnvironment, WriterLock, type WriterState } from "./domain/storage/writerLock";
import { ExportDialog } from "./components/dialogs/ExportDialog";
import { StylesPanel } from "./features/styles/StylesPanel";
import type { ExportSettings, StructureSpec } from "./domain/project/schema";
import { StructureDialog } from "./features/structure/StructureDialog";
import { assetContentIdentity, ProjectHistory } from "./domain/project/history";
import { readPortableProject } from "./domain/project/portable";
import { assertFileSize, InputError, INPUT_LIMITS } from "./domain/security/input";
import { parseProject, type OpenBioFigureProject } from "./domain/project/schema";
import {
  applyAppearancePreferences,
  loadPreferences,
  savePreferences,
  type AppPreferences,
} from "./domain/preferences/preferences";
import { createTemplateProject } from "./domain/templates/templates";
import {
  IndexedDbProjectStorage,
  type RecentProject,
} from "./domain/storage/projectStorage";
import type { FigureSummary } from "./domain/storage/figureLibrary";
import {
  createFolder,
  deleteFolder,
  emptyFolders,
  fileFigures,
  folderOf,
  LIBRARY_FOLDER,
  renameFolder,
  type FolderState,
} from "./domain/storage/figureFolders";
import { duplicateFigure } from "./domain/project/transfer";
import {
  FabricEditor,
  type EditorSnapshot,
  type LayerSnapshot,
  type SelectionSnapshot,
  type ArtworkTarget,
} from "./editor/FabricEditor";
import { ContextBar } from "./app/ContextBar";
import {
  COMMANDS,
  COMMAND_GROUP_LABELS,
  COMMAND_REASONS,
  commandReason,
  commandStateFrom,
  executeCommand,
  findCommand,
  findShortcut,
  formatShortcut,
  type CommandContext,
  type CommandState,
  type CommandSurface,
  type CommandText,
} from "./editor/commands";
import { UndoGroupContext, type UndoGroupControls } from "./features/inspector/undoGroup";
import type { UiKey } from "./i18n/runtime";
import { ArtworkEditor } from "./features/artwork/ArtworkEditor";
import { DEFAULT_ASSET_FILTERS } from "./features/assets/filters";
import { SplitRepeatDialog } from "./features/inspector/SplitRepeatDialog";
import { DeleteFigureDialog } from "./features/figures/DeleteFigureDialog";
import { FiguresPanel } from "./features/figures/FiguresPanel";
import { t, type Locale } from "./i18n/messages";
import {
  dataUrlToBytes,
  isDesktopRuntime,
  openDesktopTextFile,
  saveDesktopBinaryFile,
  saveDesktopTextFile,
} from "./platform/desktopFiles";

const storage = new IndexedDbProjectStorage();
const ACTIVE_SESSION_KEY = "openbiofigure:active-editor";
const RENDER_FAILED_NOTICE = "The figure could not be rendered. The saved project has been preserved.";

// Serializes an editor snapshot and a history entry alike. ProjectHistory rebuilds a project as
// `{...body, media, dataSources}`, so shared inputs are serialized separately with fixed field
// order. Restoring history or changing selection must not look like a content edit. Asset SVG is
// compared by a content identity rather than copied, so a changed drawing still counts as a change.
const contentJson = ({ media, dataSources, ...body }: OpenBioFigureProject) =>
  JSON.stringify({ ...body, assets: body.assets.map(asset => ({ ...asset, svg: assetContentIdentity(asset.id, asset.svg) })) }) +
  JSON.stringify(media.map((image) => [image.id, image.name, image.mimeType, image.width, image.height, image.data])) +
  JSON.stringify(dataSources.map((source) => source.id));

const AssetsPanel = lazy(async () => ({
  default: (await import("./features/assets/AssetsPanel")).AssetsPanel,
}));

type AppView = "home" | "editor" | "settings";

function rememberAssetUse(assetId: string) {
  try {
    const state = loadAssetLibraryState(window.localStorage);
    saveAssetLibraryState(
      window.localStorage,
      recordRecentAsset(state, assetId),
    );
    window.dispatchEvent(new Event(assetLibraryChangeEvent));
  } catch {
    // Asset placement must not depend on local-storage availability.
  }
}

export function App() {
  const interfaceLocale = useLocale();
  const [project, setProject] = useState(() => createProject("journal"));
  const [view, setView] = useState<AppView>("home");
  const [settingsReturnView, setSettingsReturnView] = useState<
    "home" | "editor"
  >("home");
  const [autosaveProject, setAutosaveProject] =
    useState<OpenBioFigureProject | null>(null);
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([]);
  const [figures, setFigures] = useState<FigureSummary[] | null>(null);
  const [figuresFailed, setFiguresFailed] = useState(false);
  const [figureToDelete, setFigureToDelete] = useState<FigureSummary | null>(null);
  const [confirmingSplit, setConfirmingSplit] = useState(false);
  const [folders, setFolders] = useState<FolderState>(emptyFolders);
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  // Stored thumbnails by figure ID, and the save time each was read for.
  const [thumbnails, setThumbnails] = useState<ReadonlyMap<string, string>>(() => new Map());
  const thumbnailsRef = useRef(thumbnails);
  thumbnailsRef.current = thumbnails;
  const thumbnailsRead = useRef(new Map<string, string>());
  const thumbnailTimer = useRef<number | null>(null);
  // The figure whose thumbnail is out of date: the open one once saved, or when it has none.
  const thumbnailDue = useRef<string | null>(null);
  const figuresShown = useRef(false);
  const [leftTab, setLeftTab] = useState<LeftTab>("assets");
  const [preferences, setPreferences] = useState(() =>
    loadPreferences(window.localStorage),
  );
  const [selection, setSelection] = useState<SelectionSnapshot | null>(null);
  const [layers, setLayers] = useState<LayerSnapshot[]>([]);
  const [isolation, setIsolation] = useState<{ id: string; name: string }[]>([]);
  const [filters, setFilters] = useState(DEFAULT_ASSET_FILTERS);
  const [tab, setTab] = useState<InspectorTab>("properties");
  const [zoom, setZoom] = useState(0.72);
  const [panning, setPanning] = useState(false);
  const [newDialog, setNewDialog] = useState(false);
  const [pendingSvg, setPendingSvg] = useState<PendingSvg | null>(null);
  const [shortcutsDialog, setShortcutsDialog] = useState(false);
  const [dataDialog, setDataDialog] = useState<{ documentId: string; dataset?: Dataset; readOnly?: boolean; file?: File } | null>(null);
  const [structureDialog, setStructureDialog] = useState<{ documentId: string; id?: string; spec?: StructureSpec } | null>(null);
  const [plotDialog, setPlotDialog] = useState<{ documentId: string; target?: Extract<ProjectObject, { kind: 'plot' }>; datasetId?: string } | null>(null);
  const [artworkTarget, setArtworkTarget] = useState<ArtworkTarget | null>(null);
  const [commandPalette, setCommandPalette] = useState(false);
  const [exportDialog, setExportDialog] = useState(false);
  // Whether this tab may save the open figure: only the holder of its Web Lock writes it (V16).
  const [writerState, setWriterState] = useState<WriterState>("pending");
  const [draining, setDraining] = useState(false);
  const drainRef = useRef<() => Promise<void>>(async () => undefined);
  // The autosave in flight, which a handover waits for before the lock is released.
  const savingRef = useRef<Promise<unknown> | null>(null);
  const writerRef = useRef<WriterLock | null>(null);
  // Read-only follows ownership synchronously: a handover stops new edits and text sessions before
  // its drain starts, and a failed drain makes the figure editable again with its draft.
  const applyWriterMode = () => {
    const lock = writerRef.current;
    if (!lock) return;
    editorRef.current?.setReadOnly(lock.draining || lock.state === "pending" || lock.state === "refused");
  };
  writerRef.current ??= new WriterLock(browserLockEnvironment(), {
    drain: () => drainRef.current(),
    onChange: (state) => { setWriterState(state); applyWriterMode(); },
    onDraining: (active) => { setDraining(active); applyWriterMode(); },
  });
  const writer = writerRef.current;
  // Every save, the inherited autosave's one-time migration at startup included, needs this tab's ownership.
  storage.setOwnership({
    canWrite: id => writer.canWrite(id),
    acquire: id => writer.open(id).then(state => state === "owner" || state === "fallback"),
  });
  // A pointer gesture is in progress (the context bar steps aside), and Ctrl+. requests bar focus.
  const [gestureActive, setGestureActive] = useState(false);
  const [contextBarFocus, setContextBarFocus] = useState(0);
  const readoutRef = useRef<HTMLSpanElement>(null);
  const preferencesRef = useRef(preferences);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const editorProcessingRef = useRef(false);
  const [editorProcessing, setEditorProcessing] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  // Live mirrors read by the command layer at dispatch time, which may come before React renders again.
  const editorReadyRef = useRef(false);
  const viewRef = useRef<AppView>("home");
  const blockingDialogRef = useRef(false);
  const markEditorReady = useCallback((value: boolean) => {
    editorReadyRef.current = value;
    setEditorReady(value);
  }, []);
  // Rendered mirror of `switchActive`: Home and Settings are inert and busy while it is set.
  const [switching, setSwitching] = useState(false);
  const [exportScale, setExportScale] = useState(preferences.pngExportScale);
  const [notice, setNotice] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<FabricEditor | null>(null);
  const historyRef = useRef(new ProjectHistory(project));
  const initialProjectRef = useRef(project);
  const initialPreferencesRef = useRef(preferences);
  const applyingHistory = useRef(false);
  const autosaveTimer = useRef<number | null>(null);
  const noticeTimer = useRef<number | null>(null);
  const pendingSave = useRef<OpenBioFigureProject | null>(null);
  // One document switch at a time (D-4); the editor whose first load has rendered; and the end of a
  // switch from Home or Settings, called once the first load of the editor created for its target
  // has settled, with whether it failed.
  const switchActive = useRef(false);
  const loadedEditor = useRef<FabricEditor | null>(null);
  const firstLoadSettled = useRef<((failed: boolean) => void) | null>(null);
  const figuresRequest = useRef(0);
  const openProjectRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const replacingImage = useRef(false);
  // The latest command dispatcher, for window listeners registered once per dependency change.
  const dispatchRef = useRef<(id: string, params?: Record<string, unknown>) => { ok: boolean }>(() => ({ ok: false }));
  const panStart = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);

  const refreshRecent = useCallback(async () => {
    setRecentProjects(await storage.listRecent());
  }, []);

  // Fire-and-forget: a listing failure only sets the Figures tab's error state, so it can never
  // change the outcome of the save that triggered it. Only the latest request updates the list.
  const refreshFigures = useCallback(() => {
    const request = ++figuresRequest.current;
    void storage.listFigures().then(
      (list) => {
        if (request !== figuresRequest.current) return;
        setFigures(list.figures);
        setFiguresFailed(false);
      },
      () => {
        if (request === figuresRequest.current) setFiguresFailed(true);
      },
    );
    // Folders may change in another tab; an unreadable record shows every figure as Unfiled.
    void storage.readFolders().then(
      (state) => { if (request === figuresRequest.current) setFolders(state); },
      () => undefined,
    );
  }, []);

  // Thumbnails are read for figures saved since they were last read, so a listing after every save
  // reads only the figure that changed.
  useEffect(() => {
    if (!figures) return;
    const listed = new Map(figures.map(figure => [figure.id, figure.savedAt] as const));
    const stale = figures.filter(figure => thumbnailsRead.current.get(figure.id) !== figure.savedAt).map(figure => figure.id);
    for (const id of [...thumbnailsRead.current.keys()]) if (!listed.has(id)) thumbnailsRead.current.delete(id);
    stale.forEach(id => thumbnailsRead.current.set(id, listed.get(id)!));
    const read = stale.length ? storage.readThumbnails(stale) : Promise.resolve(new Map<string, string>());
    void read.then(found => setThumbnails(current => {
      const next = new Map([...current].filter(([id]) => listed.has(id)));
      for (const id of stale) { const url = found.get(id); if (url) next.set(id, url); }
      return next;
    }), () => stale.forEach(id => thumbnailsRead.current.delete(id)));
  }, [figures]);

  // A due thumbnail is drawn from the canvas only where it is seen: while the Figures tab is shown, a
  // moment after a save, and as the figure is left. Ordinary editing never draws one. Only the tab
  // that writes the figure stores it.
  // `leaving`: the figure has been saved and is still drawn as it is left; any other time a load or
  // switch in progress may have half-drawn the canvas, so nothing is taken.
  const captureThumbnail = useCallback((leaving = false) => {
    if (thumbnailTimer.current) window.clearTimeout(thumbnailTimer.current);
    thumbnailTimer.current = null;
    const editor = editorRef.current;
    if (!editor || loadedEditor.current !== editor || (!leaving && (switchActive.current || !editorReadyRef.current))) return;
    const id = editor.getProject().metadata.id;
    if (thumbnailDue.current !== id || !writerRef.current?.canWrite(id)) return;
    const url = editor.getThumbnail();
    if (!url) return;
    thumbnailDue.current = null;
    void storage.saveThumbnail(id, url).then(
      () => setThumbnails(current => new Map(current).set(id, url)),
      () => { thumbnailDue.current ??= id; },
    );
  }, []);
  const scheduleThumbnail = useCallback((delay = 1500) => {
    if (thumbnailTimer.current) window.clearTimeout(thumbnailTimer.current);
    thumbnailTimer.current = window.setTimeout(() => captureThumbnail(), delay);
  }, [captureThumbnail]);
  // A save of figure `id` makes its thumbnail due; the Figures tab, if shown, gets it a moment later.
  const thumbnailOutdated = useCallback((id: string) => {
    thumbnailDue.current = id;
    if (figuresShown.current) scheduleThumbnail();
  }, [scheduleThumbnail]);
  useEffect(() => {
    figuresShown.current = view === "editor" && leftTab === "figures";
    if (figuresShown.current) scheduleThumbnail(300);
    else if (thumbnailTimer.current) { window.clearTimeout(thumbnailTimer.current); thumbnailTimer.current = null; }
  }, [view, leftTab, scheduleThumbnail]);

  const showNotice = useCallback((text: string) => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 5000);
  }, []);

  // A file open clears the notice of an earlier action first, so a visible "Project opened" always
  // refers to an open whose switch has finished.
  const clearNotice = () => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = null;
    setNotice(null);
  };

  // A transient snapshot previews an open undo group: it is shown, but recorded and saved only when
  // the group ends. Every other content change is one labelled history step and one autosave.
  const handleSnapshot = useCallback(
    (snapshot: EditorSnapshot) => {
      setProject(snapshot.project);
      setSelection(snapshot.selection);
      setLayers(snapshot.layers);
      setIsolation(snapshot.isolation);
      if (applyingHistory.current || snapshot.transient) return;
      if (contentJson(snapshot.project) === contentJson(historyRef.current.current)) return;
      historyRef.current.push(snapshot.project, snapshot.label);
      pendingSave.current = snapshot.project;
      setSaveState("saving");
      if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current);
      autosaveTimer.current = window.setTimeout(() => {
        autosaveTimer.current = null;
        // Only the tab holding this figure's lock saves it; the edit stays pending otherwise.
        if (!writerRef.current?.canWrite(snapshot.project.metadata.id)) return;
        const saving = storage.save(snapshot.project);
        savingRef.current = saving;
        void saving
          .finally(() => { if (savingRef.current === saving) savingRef.current = null; })
          .then(async () => {
            refreshFigures();
            await refreshRecent();
            if (pendingSave.current === snapshot.project) {
              pendingSave.current = null;
              setAutosaveProject(snapshot.project);
              setSaveState("saved");
            }
            thumbnailOutdated(snapshot.project.metadata.id);
          })
          .catch((error: unknown) => {
            if (pendingSave.current === snapshot.project) setSaveState("error");
            if (error instanceof InputError && error.code === "storage_full") showNotice(error.message);
          });
      }, 450);
    },
    [refreshRecent, refreshFigures, showNotice, thumbnailOutdated],
  );

  const importImageFile = useCallback(async (file: File, point?: {x: number; y: number}, replace = false) => {
    const editor = editorRef.current;
    if (!editor) return;
    const documentId = editor.getProject().metadata.id;
    try {
      const image = await prepareImageFile(await toStorableImage(file));
      // A preparation that completes during a switch is dropped: while the next figure is staged, the
      // editor still reports this one, but an insertion started then would land in the next figure.
      if (switchActive.current || editorRef.current !== editor || editor.getProject().metadata.id !== documentId) return;
      const inserted = replace ? await editor.replaceSelectedImage(image) : await editor.addImage(image, point);
      if (inserted) setTab("properties");
    } catch (error) {
      showNotice(error instanceof InputError ? error.message : "Image import failed. Your figure is still open.");
    }
  }, [showNotice]);

  useEffect(() => {
    let active = true;
    void storage
      .load()
      .then(async (saved) => {
        if (!active) return;
        const restored = saved ?? initialProjectRef.current;
        initialProjectRef.current = restored;
        setProject(restored);
        setAutosaveProject(saved);
        if (storage.recoveredPreviousRevision) showNotice("Recovered the previous valid saved revision. Export a backup before continuing.");
        refreshFigures();
        setRecentProjects(await storage.listRecent());
        historyRef.current = new ProjectHistory(restored);
        if (
          saved &&
          (window.sessionStorage.getItem(ACTIVE_SESSION_KEY) ||
            initialPreferencesRef.current.startup === "reopen")
        ) {
          setView("editor");
        }
        setReady(true);
      })
      .catch(() => {
        if (active) {
          setSaveState("error");
          refreshFigures();
          setReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, [showNotice, refreshFigures]);

  useEffect(() => {
    if (!ready || view !== "editor" || !canvasRef.current || editorRef.current)
      return;
    const editor = new FabricEditor(
      canvasRef.current,
      initialProjectRef.current,
      handleSnapshot,
      error => showNotice(error instanceof InputError ? error.message : d(initialProjectRef.current.settings.locale, 'error')),
      busy => { editorProcessingRef.current = busy; setEditorProcessing(busy); },
    );
    // No user mutation reaches the figure while a document switch or its first load is in progress.
    editor.setMutationGate(() => !switchActive.current && editorReadyRef.current);
    editorRef.current = editor;
    let active = true;
    // A switch waiting for this editor's first load ends once it has settled, or once the editor is
    // gone; the switch never outlives the editor it opened. Returns whether a switch was waiting.
    const settleFirstLoad = (failed: boolean) => {
      const settled = firstLoadSettled.current;
      firstLoadSettled.current = null;
      settled?.(failed);
      return settled !== null;
    };
    // During a switch, the switch restores the shell when it ends, and reports a failed load after
    // its own steps, so no later notice of the switch replaces this one.
    void editor.ready.then(() => {
      if (!active) return;
      loadedEditor.current = editor;
      if (!switchActive.current) markEditorReady(true);
      settleFirstLoad(false);
    }).catch(() => {
      if (active) {
        loadedEditor.current = editor;
        if (!switchActive.current) markEditorReady(true);
        if (!settleFirstLoad(true)) showNotice(RENDER_FAILED_NOTICE);
      }
    });
    return () => {
      active = false;
      if (loadedEditor.current !== editor) settleFirstLoad(false);
      markEditorReady(false);
      editor.dispose();
      editorProcessingRef.current = false; setEditorProcessing(false);
      editorRef.current = null;
    };
  }, [ready, view, handleSnapshot, showNotice, markEditorReady]);

  useEffect(() => {
    savePreferences(window.localStorage, preferences);
    applyAppearancePreferences(preferences);
  }, [preferences]);

  // Editor-only preferences, the zoom (snap distances are screen pixels) and the live readout.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const round = (value: number) => Math.round(value * 100) / 100;
    editor.setEditorOptions({
      smartGuides: preferences.smartGuides, spacingGuides: preferences.spacingGuides, measurementLabels: preferences.measurementLabels,
      snapTolerancePx: preferences.snapTolerancePx, zoom, referencePoint: preferences.referencePoint,
      constrainProportions: preferences.constrainProportions, scaleStrokes: preferences.scaleStrokes,
      guideLabels: { align: uiText("Align"), center: uiText("Center"), page: uiText("Page"), gap: uiText("Gap"), guide: uiText("Guide") },
      onReadout: (readout) => {
        if (!readoutRef.current) return;
        readoutRef.current.textContent = readout === null ? ""
          : readout.kind === "move" ? uiText("Offset {{dx}}, {{dy}} px", { dx: round(readout.dx), dy: round(readout.dy) })
          : uiText("Size {{width}} × {{height}} px", { width: round(readout.width), height: round(readout.height) });
      },
      onGesture: setGestureActive,
    });
  }, [preferences, zoom, interfaceLocale, editorReady]);

  useEffect(() => {
    setExportScale(preferences.pngExportScale);
  }, [preferences.pngExportScale]);

  useEffect(() => {
    // An open text-editing session or undo group with changes is unsaved work too.
    const protectUnsavedChanges = (event: BeforeUnloadEvent) => {
      if (saveState !== "saving" && saveState !== "error" && !editorRef.current?.hasUnsavedDraft()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectUnsavedChanges);
    return () =>
      window.removeEventListener("beforeunload", protectUnsavedChanges);
  }, [saveState]);

  // Saves pending edits until none is left: an edit that arrives while an earlier save is in
  // flight is saved by the next pass (D-4). An open text session, undo group or preparing edit is
  // finished first, so its draft is part of what is saved; if saving fails, it stays in the figure.
  // An autosave already in flight is awaited first, and the editor is settled again after every pass,
  // so a draft finished during a save is saved before this returns.
  const persistPending = useCallback(async () => {
    for (;;) {
      await savingRef.current?.catch(() => undefined);
      await editorRef.current?.settle();
      const next = pendingSave.current;
      if (!next) {
        if (savingRef.current || editorRef.current?.hasUnsavedDraft()) continue;
        return;
      }
      if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
      if (!writerRef.current?.canWrite(next.metadata.id))
        throw new InputError("read_only", "This figure is being edited in another tab. Choose Edit here to take over.");
      try {
        await storage.save(next);
        if (pendingSave.current === next) {
          pendingSave.current = null;
          setAutosaveProject(next);
          setSaveState("saved");
        }
        refreshFigures();
        await refreshRecent();
      } catch {
        setSaveState("error");
        throw new InputError("save_failed", "Your current edits could not be saved locally. Download a project backup before switching figures.");
      }
    }
  }, [refreshRecent, refreshFigures]);
  // The writer lock drains through the same path before it lets another tab write.
  drainRef.current = persistPending;

  // Opens `next` (from Home or Settings without an editor, otherwise in the editor) and saves it.
  const showProject = useCallback(
    async (next: OpenBioFigureProject, resetHistory: boolean) => {
      if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current);
      // The previous figure is drained and released, then this one requested; another tab holding it
      // leaves this one read-only, and nothing is saved until the lock is granted.
      await writer.open(next.metadata.id);
      // A failed save leaves the opened target pending, so the next autosave or drain retries it,
      // and rejects with the notice for the switch (the storage_full text for a full disk).
      const saveTarget = async (target: OpenBioFigureProject) => {
        if (!writer.canWrite(target.metadata.id)) return;
        try {
          await storage.save(target);
        } catch (error) {
          if (!pendingSave.current) pendingSave.current = target;
          setSaveState("error");
          throw error instanceof InputError && error.code === "storage_full"
            ? error
            : new InputError("save_failed", "This figure is open but could not be saved locally. Download a project backup.");
        }
      };
      const editor = editorRef.current;
      if (!editor) {
        next = parseProject(next);
        initialProjectRef.current = next;
        setProject(next);
        setSelection(null);
        setLayers([]);
        historyRef.current = new ProjectHistory(next);
        window.sessionStorage.setItem(ACTIVE_SESSION_KEY, "true");
        // The switch lasts until the editor created for the target has finished its first load,
        // whether that load or the target's save succeeds or fails. A failed load rejects the
        // switch with the render notice, as a failed load in an open editor does.
        const firstLoad = new Promise<boolean>((resolve) => {
          firstLoadSettled.current = resolve;
        });
        setView("editor");
        let failed = false;
        try {
          setSaveState("saving");
          await saveTarget(next);
          setAutosaveProject(next);
          refreshFigures();
          await refreshRecent();
          setSaveState("saved");
        } finally {
          failed = await firstLoad;
        }
        if (failed) throw new InputError("render_failed", RENDER_FAILED_NOTICE);
        return;
      }
      applyingHistory.current = true;
      try {
        // An editor still running its first load (a figure restored at startup) finishes it first, so
        // that older load can never commit after the target; whether it failed does not matter here.
        if (loadedEditor.current !== editor) await editor.ready.catch(() => undefined);
        // Undo, redo and other edits of the open figure update its canvas objects in place when they
        // can; a different document is always loaded afresh.
        await (resetHistory ? editor.load(next) : editor.apply(next));
        next = editor.getProject();
        setProject(next);
        setSelection(editor.getSelection());
        setLayers(editor.getLayers());
        // A copied appearance belongs to the figure it was copied in.
        if (resetHistory) { historyRef.current = new ProjectHistory(next); editor.clearStyleClipboard(); }
        else historyRef.current.replace(next);
      } finally {
        applyingHistory.current = false;
      }
      await saveTarget(next);
      setAutosaveProject(next);
      refreshFigures();
      await refreshRecent();
      setSaveState("saved");
      // An undo or redo changed the figure; one opened without a thumbnail, such as one saved before
      // thumbnails existed, needs one too.
      if (!resetHistory || !thumbnailsRef.current.has(next.metadata.id)) thumbnailOutdated(next.metadata.id);
    },
    [refreshRecent, refreshFigures, thumbnailOutdated],
  );

  // The switch boundary (D-4) around every change of document: the shell is inert before anything
  // is flushed, every pending edit is saved, and only then is the target decided, loaded and saved.
  // A failed flush rejects with `save_failed` before the target is touched, so the open figure stays.
  // Only one switch runs at a time: a request made during it is ignored and resolves to false.
  const switchDocument = useCallback(
    async (target: () => OpenBioFigureProject | Promise<OpenBioFigureProject>, resetHistory = true) => {
      if (switchActive.current) return false;
      switchActive.current = true;
      setSwitching(true);
      markEditorReady(false);
      try {
        await persistPending();
        let next = await target();
        // An edit that completed during the lookup is saved first, and the target is looked up again
        // against the committed content. The target is shown in the same task as the check that
        // nothing is pending: `showProject` stops accepting edits for the old figure before it awaits.
        while (pendingSave.current) {
          await persistPending();
          next = await target();
        }
        // The figure being left is still drawn: a thumbnail due for it is taken now.
        if (editorRef.current?.getProject().metadata.id !== next.metadata.id) captureThumbnail(true);
        await showProject(next, resetHistory);
        return true;
      } finally {
        switchActive.current = false;
        setSwitching(false);
        // Only this switch restores the shell, once the editor showing the target has rendered; a
        // switch that created that editor has waited for its first load.
        if (editorRef.current && loadedEditor.current === editorRef.current) markEditorReady(true);
      }
    },
    [persistPending, showProject, markEditorReady, captureThumbnail],
  );

  const activateProject = useCallback(
    (next: OpenBioFigureProject) => switchDocument(() => next),
    [switchDocument],
  );

  const replaceProject = useCallback(
    async (next: OpenBioFigureProject, resetHistory = true) => {
      if (!editorRef.current) return false;
      return switchDocument(() => next, resetHistory);
    },
    [switchDocument],
  );

  // A file opens as decided by content once pending edits are saved (D-5).
  const openProjectFile = useCallback(
    (file: OpenBioFigureProject) => switchDocument(() => storage.resolveImport(file)),
    [switchDocument],
  );

  const openOrReplaceProject = useCallback(
    async (next: OpenBioFigureProject) => {
      if (editorRef.current) return replaceProject(next);
      return activateProject(next);
    },
    [activateProject, replaceProject],
  );

  // History moves only when its switch can run. Work in progress (a text session, an undo group, a
  // drag or a preparing edit) becomes its own step first, so Undo reverts it rather than losing it.
  // An edit inside a component or repeat that could not be published (its notice was shown) never
  // became a step; Undo removes it and shows the figure as last published.
  const undo = useCallback(async () => {
    if (switchActive.current) return;
    const editor = editorRef.current;
    try {
      await editor?.settle();
    } catch (error) {
      if (error instanceof InputError && error.code === "draft_failed" && await editor?.discardDrafts()) showNotice("Undo");
      return;
    }
    if (switchActive.current) return;
    const previous = historyRef.current.undo();
    if (previous) {
      await replaceProject(previous, false);
      showNotice("Undo");
    }
  }, [replaceProject, showNotice]);
  const redo = useCallback(async () => {
    if (switchActive.current) return;
    try {
      await editorRef.current?.settle();
    } catch {
      return;
    }
    if (switchActive.current) return;
    const next = historyRef.current.redo();
    if (next) {
      await replaceProject(next, false);
      showNotice("Redo");
    }
  }, [replaceProject, showNotice]);

  const fitToScreen = useCallback(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const next = Math.min(
      (workspace.clientWidth - 80) / project.document.width,
      (workspace.clientHeight - 80) / project.document.height,
      1.5,
    );
    setZoom(Math.max(0.1, next));
    window.requestAnimationFrame(() => {
      workspace.scrollTo({ left: 0, top: 0, behavior: "smooth" });
    });
  }, [project.document.height, project.document.width]);


  useEffect(() => {
    if (!ready || view !== "editor" || !editorRef.current) return;
    const frame = window.requestAnimationFrame(fitToScreen);
    return () => window.cancelAnimationFrame(frame);
  }, [ready, view, fitToScreen]);

  const addAsset = useCallback(
    async (asset: AssetMetadata, point?: { x: number; y: number }) => {
      const editor = editorRef.current;
      if (!editor) return;
      const documentId = editor.getProject().metadata.id;
      try {
        const svg = sanitizeSvg(await seedProvider.loadSvg(asset)).svg;
        // Dropped during a switch, as in importImageFile.
        if (switchActive.current || editorRef.current !== editor || editor.getProject().metadata.id !== documentId) return;
        const { file, integrity, ...metadata } = asset;
        void file;
        void integrity;
        const firstShareAlike = getLicensePolicy(asset.license.id)?.shareAlike && !editor.getProject().assets.some(existing => getLicensePolicy(existing.license.id)?.shareAlike);
        const inserted = await editor.addAsset(
          { ...metadata, svg, verified: true },
          point,
        );
        if (!inserted) return;
        if (firstShareAlike) showNotice(t('en', "shareAlikeInsertion"));
        rememberAssetUse(asset.id);
        setTab("properties");
      } catch (error) {
        showNotice(error instanceof InputError ? error.message : "This drawing could not be loaded. Please retry or refresh the app.");
      }
    },
    [showNotice, project.settings.locale],
  );

  const handleDrop = async (event: DragEvent) => {
    event.preventDefault();
    const id = event.dataTransfer.getData("application/x-openbiofigure-asset");
    const canvas = document.querySelector(".canvas-container")?.getBoundingClientRect();
    const point = canvas ? {
      x: (event.clientX - canvas.left) / zoom,
      y: (event.clientY - canvas.top) / zoom,
    } : undefined;
    // A browser may include the thumbnail as a file in a library drag. Resolve
    // the catalog ID first; only its verified SVG may be inserted as artwork.
    if (event.dataTransfer.types.includes("application/x-openbiofigure-asset")) {
      const editor = editorRef.current;
      const documentId = editor?.getProject().metadata.id;
      const asset = await seedProvider.find(id);
      // The drop belongs to the figure it was made in; discard a stale lookup.
      if (!asset || !point || switchActive.current || editorRef.current !== editor || editor?.getProject().metadata.id !== documentId) return;
      await addAsset(asset, point);
      return;
    }
    const file = event.dataTransfer.files[0];
    if (file) {
      await importImageFile(file, point);
    }
  };

  const handleSvgFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    try {
      assertFileSize(file.size, INPUT_LIMITS.svgBytes);
      const result = sanitizeImportedSvg(await file.text());
      setPendingSvg({
        fileName: file.name,
        svg: result.svg,
        changed: result.changed,
      });
    } catch (error) {
      showNotice(error instanceof InputError ? error.message : "SVG import failed");
    }
  };

  const runExport = async (operation: () => Promise<void>) => {
    try {
      await operation();
    } catch (error) {
      showNotice(error instanceof InputError ? error.message : "Export failed. Your figure is still open; try a smaller export or save the project.");
    }
  };

  // Exports read the figure only after an open text session, undo group or preparing edit has been
  // committed, so the file always carries what the canvas shows.
  const settledProject = async () => {
    const editor = editorRef.current;
    if (!editor) return project;
    await editor.settle();
    return editor.getProject();
  };

  const exportProject = () => runExport(async () => {
    const current = await settledProject();
    const filename = `${safeFileStem(current.metadata.title)}.obf.json`;
    const contents = buildProjectJson(current);
    if (
      !(await saveDesktopTextFile(contents, filename, [
        { name: product.displayName + " project", extensions: ["obf.json", "json"] },
      ]))
    ) {
      makeDownload(contents, "application/json", filename);
    }
  });
  const exportSvg = () => runExport(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const current = await settledProject();
    const filename = `${safeFileStem(current.metadata.title)}.svg`;
    const contents = buildSvgExport(editor.getSvg(), current);
    if (
      !(await saveDesktopTextFile(contents, filename, [
        { name: "Scalable Vector Graphics", extensions: ["svg"] },
      ]))
    ) {
      makeDownload(contents, "image/svg+xml", filename);
    }
    showNotice("SVG exported");
  });
  const exportPng = () => runExport(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const current = await settledProject();
    const dataUrl = editor.getPng(exportScale);
    const filename = `${safeFileStem(current.metadata.title)}@${exportScale}x.png`;
    if (
      !(await saveDesktopBinaryFile(await dataUrlToBytes(dataUrl), filename, [
        { name: "Portable Network Graphics", extensions: ["png"] },
      ]))
    ) {
      const anchor = document.createElement("a");
      anchor.href = dataUrl;
      anchor.download = filename;
      anchor.click();
    }
    showNotice(`PNG exported at ${exportScale}×`);
  });
  // The same image as Export PNG, onto the clipboard for pasting into slides or chat.
  const copyPng = () => runExport(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    await settledProject();
    // fetch() on a data: URL is blocked by the CSP (connect-src 'self'), so decode it directly.
    const blob = new Blob([(await dataUrlToBytes(editor.getPng(exportScale))) as Uint8Array<ArrayBuffer>], { type: "image/png" });
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); }
    catch (error) {
      if (error instanceof DOMException && error.name === "NotAllowedError") { showNotice("The browser blocked clipboard access. Use Export PNG instead."); return; }
      throw error;
    }
    showNotice(`PNG copied at ${exportScale}×`);
  });
  const exportPdf = () => runExport(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const current = await settledProject();
    await preparePdfPrint(editor.getSvg(), current);
    showNotice("Choose Save as PDF in the print dialog. The figure remains vector artwork.");
    openPdfPrintDialog();
  });
  const exportAttributions = (format: "markdown" | "text") => runExport(async () => {
    const output = generateAttributions(await settledProject());
    const markdown = format === "markdown";
    const contents = markdown ? output.markdown : output.text;
    const filename = markdown ? "ATTRIBUTIONS.md" : "Attribution.txt";
    if (
      !(await saveDesktopTextFile(contents, filename, [
        {
          name: markdown ? "Markdown" : "Plain text",
          extensions: [markdown ? "md" : "txt"],
        },
      ]))
    ) {
      makeDownload(
        contents,
        markdown ? "text/markdown" : "text/plain",
        filename,
      );
    }
  });
  const exportCredits = () => runExport(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const snapshot = await settledProject();
    const png = await dataUrlToBytes(editor.getPng(exportScale));
    const bytes = buildCreditsPackage(editor.getSvg(), png, snapshot);
    makeDownload(new Blob([bytes as Uint8Array<ArrayBuffer>], {type: "application/zip"}), "application/zip", safeFileStem(snapshot.metadata.title) + "-with-credits.zip");
    showNotice(t('en', "creditsExported"));
  });

  // The export dialog's files: every chosen region (the page or top-level panels) in every row, at its
  // physical size. A panel is rendered alone and credited from its own reduced project.
  const exportWithSettings = (settings: ExportSettings) => runExport(async () => {
    const editor = editorRef.current;
    if (!editor) return;
    const current = await settledProject();
    if (JSON.stringify(settings) !== JSON.stringify(current.document.export)) editor.setExportSettings(settings);
    const regions = settings.scope === "figure" ? [editor.exportRegion(null)] : settings.regions.map(id => editor.exportRegion(id));
    if (!regions.length) throw new InputError("missing_region", "Choose at least one panel to export.");
    const stem = safeFileStem(current.metadata.title);
    let written = 0;
    for (const region of regions) {
      const scoped = editor.regionProject(region);
      for (const row of settings.rows) {
        const filename = exportFileName(stem, region, row);
        const transparent = row.background === "transparent";
        if (row.format === "svg") {
          const contents = withPhysicalSize(buildSvgExport(editor.getRegionSvg(region, transparent), scoped), region.width, region.height, region.left, region.top);
          if (!(await saveDesktopTextFile(contents, filename, [{ name: "Scalable Vector Graphics", extensions: ["svg"] }])))
            makeDownload(contents, "image/svg+xml", filename);
        } else if (row.format === "png") {
          const raster = editor.getRegionRaster(region, row.dpi, transparent);
          const blob = await new Promise<Blob | null>(resolve => raster.toBlob(resolve, "image/png"));
          if (!blob) throw new InputError("export_failed", "The PNG could not be rendered.");
          const bytes = setPngResolution(new Uint8Array(await blob.arrayBuffer()), row.dpi);
          if (!(await saveDesktopBinaryFile(bytes, filename, [{ name: "Portable Network Graphics", extensions: ["png"] }])))
            makeDownload(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/png" }), "image/png", filename);
        } else {
          await preparePdfPrint(editor.getRegionSvg(region, transparent), scoped, region);
          openPdfPrintDialog();
        }
        written++;
      }
    }
    setExportDialog(false);
    showNotice(uiText("Exported {{count}} files", { count: written }));
  });

  // Selects an object named by the publication check: the top-level object that contains it.
  const selectFinding = (id: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    const contains = (object: ProjectObject): boolean => object.id === id || (object.kind === "group" && object.children.some(contains));
    const top = editor.getProject().objects.find(contains);
    if (top) { setExportDialog(false); editor.select(top.id); setTab("properties"); }
  };

  const openDesktopProject = async () => {
    const file = await openDesktopTextFile([
      { name: product.displayName + " project", extensions: ["obf.json", "json"] },
    ]);
    if (!file || switchActive.current) return;
    clearNotice();
    try {
      await prepareProjectPlots(parseBoundedJson(file.contents));
      if (await openProjectFile(
        readPortableProject(file.contents),
      )) showNotice("Project opened");
    } catch (error) {
      showNotice(
        error instanceof InputError ? error.message : "Project could not be opened",
      );
    }
  };

  const importDesktopSvg = async () => {
    const file = await openDesktopTextFile([
      { name: "Scalable Vector Graphics", extensions: ["svg"] },
    ]);
    if (!file) return;
    try {
      const result = sanitizeImportedSvg(file.contents);
      setPendingSvg({
        fileName: file.fileName,
        svg: result.svg,
        changed: result.changed,
      });
    } catch (error) {
      showNotice(error instanceof InputError ? error.message : "SVG import failed");
    }
  };

  const openProject = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || switchActive.current) return;
    clearNotice();
    try {
      assertFileSize(file.size, INPUT_LIMITS.projectBytes);
      const contents = await file.text();
      await prepareProjectPlots(parseBoundedJson(contents));
      const next = readPortableProject(contents);
      if (await openProjectFile(next)) showNotice("Project opened");
    } catch (error) {
      showNotice(
        error instanceof InputError ? error.message : "Project could not be opened",
      );
    }
  };

  const notifySwitchFailure = (error: unknown) =>
    showNotice(error instanceof InputError ? error.message : "The figure could not be opened.");
  // A save failure during a switch (the flush, or the target's own save) keeps its own notice.
  const isSaveFailure = (error: unknown) =>
    error instanceof InputError && (error.code === "save_failed" || error.code === "storage_full");

  const openSavedFigure = (id: string) => {
    if (id === project.metadata.id) return;
    void switchDocument(() => storage.loadFigure(id)).catch(notifySwitchFailure);
  };

  const deleteSavedFigure = (figure: FigureSummary) => {
    setFigureToDelete(null);
    void storage.deleteFigure(figure.id).then(
      () => {
        refreshFigures();
        void refreshRecent().catch(() => undefined);
        // The deleted row held focus; the Figures tab is the nearest stable target.
        window.requestAnimationFrame(() => document.getElementById(leftTabId("figures"))?.focus());
      },
      (error: unknown) =>
        showNotice(error instanceof InputError && error.code === "figure_in_use"
          ? error.message
          : "The saved figure could not be deleted. Nothing was removed."),
    );
  };

  const reuseFailure = (error: unknown) =>
    showNotice(error instanceof InputError ? error.message : COMMAND_REASONS.failed);

  // A copy of another saved figure (its last save) enters the open one as one step. Dropped when the
  // open figure changed meanwhile, as in importImageFile.
  const insertSavedFigure = (id: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    const documentId = editor.getProject().metadata.id;
    if (id === documentId) return;
    void storage.loadFigure(id).then(async source => {
      if (switchActive.current || editorRef.current !== editor || editor.getProject().metadata.id !== documentId) return;
      if (await editor.insertFigure(source)) setTab("properties");
    }).catch(reuseFailure);
  };

  // The open figure is copied as shown, with its pending edits; another one as last saved. The copy is
  // filed with the original and listed, not opened.
  const duplicateSavedFigure = (id: string) => {
    const editor = editorRef.current;
    const live = editor && editor.getProject().metadata.id === id ? editor : null;
    void (live ? Promise.resolve(live.getProject()) : storage.loadFigure(id)).then(async source => {
      const copy = duplicateFigure(source, uiText("{{title}} (copy)", { title: source.metadata.title }));
      await storage.addFigure(copy, { folder: folderOf(foldersRef.current, id), thumbnail: live?.getThumbnail() ?? thumbnailsRef.current.get(id) ?? null });
      refreshFigures();
      showNotice(uiText("Saved a copy: {{title}}", { title: copy.metadata.title }));
    }).catch(reuseFailure);
  };

  const saveSelectionToLibrary = () => {
    const editor = editorRef.current;
    const selection = editor?.getSelection();
    if (!editor || !selection) return;
    try {
      const title = selection.count === 1 ? selection.name : uiText("Part of {{title}}", { title: editor.getProject().metadata.title });
      const part = editor.selectionAsFigure(title);
      if (!part) return;
      void storage.addFigure(part.project, { folder: LIBRARY_FOLDER, thumbnail: part.thumbnail }).then(() => {
        refreshFigures();
        showNotice(uiText("Saved to Library: {{title}}", { title: part.project.metadata.title }));
      }, reuseFailure);
    } catch (error) {
      reuseFailure(error);
    }
  };

  // Every folder change is applied to the folders as committed, so another tab's change is kept.
  const changeFolders = (change: (state: FolderState) => FolderState) =>
    storage.updateFolders(change).then(
      (next) => { setFolders(next); return next; },
      (error: unknown) => { reuseFailure(error); refreshFigures(); return null; },
    );
  const createFigureFolder = async (name: string) => {
    const id = `folder-${globalThis.crypto.randomUUID()}`;
    return (await changeFolders(state => createFolder(state, name, id))) ? id : null;
  };
  const deleteFigureFolder = (id: string) =>
    void changeFolders(state => deleteFolder(state, id)).then(next => {
      if (next) showNotice(uiText("Folder deleted. Its figures are now Unfiled."));
    });

  // The search is found by its data attribute, because its label is translated.
  const focusAssetSearch = () => {
    setLeftTab("assets");
    window.requestAnimationFrame(() =>
      document
        .querySelector<HTMLInputElement>("input[data-asset-search]")
        ?.focus(),
    );
  };

  const onPanStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panning || !workspaceRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    panStart.current = {
      x: event.clientX,
      y: event.clientY,
      left: workspaceRef.current.scrollLeft,
      top: workspaceRef.current.scrollTop,
    };
  };
  const onPanMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panStart.current || !workspaceRef.current) return;
    workspaceRef.current.scrollLeft =
      panStart.current.left - (event.clientX - panStart.current.x);
    workspaceRef.current.scrollTop =
      panStart.current.top - (event.clientY - panStart.current.y);
  };

  const publication = checkPublication(project);
  const locale: Locale = interfaceLocale;
  const selectedArtwork = project.objects.find(object => object.id === selection?.id && object.kind === 'svg');
  const selectionAssetId = selectedArtwork?.kind === 'svg' ? selectedArtwork.assetId : undefined;
  const localized = { assets: t(locale, 'assets'), style: t(locale, 'style'), layers: t(locale, 'layers'), saving: t(locale, 'saving'), saveFailed: t(locale, 'saveFailed'), savedLocally: t(locale, 'savedLocally') };

  const applyPreferences = (next: OpenBioFigureProject) => {
    next.settings.grid.size = preferences.gridSize;
    next.settings.grid.snap = preferences.snapToGrid;
    return next;
  };

  // While a switch owns the document, the file picker and the New dialog stay closed (D-4).
  const requestOpenProject = () => {
    if (switchActive.current) return;
    if (isDesktopRuntime()) void openDesktopProject();
    else openProjectRef.current?.click();
  };
  const openNewDialog = () => {
    if (!switchActive.current) setNewDialog(true);
  };

  // Every key binding comes from the command registry and dispatches its command, which decides with
  // the live state whether it may run: a switch, a load or a blocking dialog refuses document changes,
  // so the delete confirmation keeps its keys and pastes. Ctrl or ⌘ combinations are always claimed;
  // other keys only when their command runs. The artwork, data and plot editors own the keyboard.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (editorProcessingRef.current || artworkTarget || dataDialog || plotDialog || structureDialog || confirmingSplit) return;
      const target = event.target as HTMLElement;
      const typing = target.matches("input, textarea, select") || target.isContentEditable;
      const match = findShortcut(event, typing);
      if (!match) return;
      if (match.shortcut.via === "hold" && event.repeat) return;
      const outcome = dispatchRef.current(match.command.id, match.shortcut.params);
      if (match.shortcut.mod || (outcome.ok && match.shortcut.via !== "hold")) event.preventDefault();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " ") dispatchRef.current("command-pan", { active: false });
    };
    // The paste event decides between a local image and the editor's internal object clipboard.
    const onPaste = (event: ClipboardEvent) => {
      if (editorProcessingRef.current || artworkTarget || dataDialog || plotDialog || structureDialog || confirmingSplit || switchActive.current || figureToDelete || (event.target instanceof HTMLElement &&
        (event.target.matches("input, textarea, select") || event.target.isContentEditable))) return;
      // Any image the browser can read: other apps and web pages copy PNG, TIFF, WebP or GIF; it is re-encoded if needed.
      const files = [...(event.clipboardData?.files ?? []), ...[...(event.clipboardData?.items ?? [])].flatMap(item => item.kind === "file" ? [item.getAsFile()].filter((file): file is File => !!file) : [])];
      const image = files.find(file => file.type === "image/png") ?? files.find(file => file.type.startsWith("image/") && file.type !== "image/svg+xml");
      if (image) { event.preventDefault(); void importImageFile(image); }
      else if (dispatchRef.current("command-paste").ok) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("paste", onPaste);
    };
  }, [artworkTarget, importImageFile, figureToDelete, dataDialog, plotDialog, structureDialog, confirmingSplit]);

  // Navigation is ignored while a switch owns the document, also when one starts during its save.
  const goHome = () => {
    if (switchActive.current) return;
    void persistPending().then(() => {
      if (switchActive.current) return;
      captureThumbnail(true);
      window.sessionStorage.removeItem(ACTIVE_SESSION_KEY);
      setView("home");
    }).catch(error => showNotice(error instanceof InputError ? error.message : "The current figure could not be saved."));
  };

  const openSettings = (returnTo: "home" | "editor") => {
    if (switchActive.current) return;
    void persistPending().then(() => {
      if (switchActive.current) return;
      if (returnTo === "editor") captureThumbnail(true);
      setSettingsReturnView(returnTo);
      setView("settings");
    }).catch(error => showNotice(error instanceof InputError ? error.message : "The current figure could not be saved."));
  };

  // A dialog that edits the figure opens after an open text session is committed, so the draft is
  // neither lost behind it nor replaced by the dialog's edit.
  const openData = (dataset?: Dataset, readOnly = false, file?: File) => {
    const editor = editorRef.current;
    if (!editor || switchActive.current) return;
    editor.finishTextEditing();
    setDataDialog({ documentId: editor.getProject().metadata.id, dataset, readOnly, file });
  };
  const openPlot = (datasetId?: string) => {
    const editor = editorRef.current;
    if (!editor || switchActive.current) return;
    editor.finishTextEditing();
    setPlotDialog({ documentId: editor.getProject().metadata.id, datasetId });
  };
  // The selected structure drawing is redrawn; with none selected, a new structure is inserted.
  const openStructure = () => {
    const editor = editorRef.current;
    if (!editor || switchActive.current) return;
    editor.finishTextEditing();
    const selection = editor.getSelection();
    setStructureDialog({ documentId: editor.getProject().metadata.id, ...(selection?.count === 1 && selection.structure && !selection.locked ? { id: selection.id ?? undefined, spec: selection.structure } : {}) });
  };
  const openSelectedPlot = () => {
    const editor = editorRef.current;
    if (!editor || switchActive.current) return;
    editor.finishTextEditing();
    const current = editor.getProject();
    // A plot selected inside an open instance or repeat is the one its definition or source stores.
    const target = allPlots(current.objects, current.components).find(plot => plot.id === editor.getSelection()?.id);
    if (target) setPlotDialog({ documentId: current.metadata.id, target });
  };
  const applyDataset = async (source: DataSource, dataset: Dataset, documentId: string) => {
    const editor = editorRef.current;
    if (!editor || switchActive.current || editor.getProject().metadata.id !== documentId) throw new InputError('data_stale', d(locale, 'error'));
    // Edits inside an open instance or repeat become their own steps before the data change rebuilds the figure.
    await editor.settle();
    const current = editor.getProject(), previous = current.datasets.find(item => item.id === dataset.id);
    // Column keys follow the replaced dataset in every plot that draws it, including definitions and repeat sources.
    const remap = (objects: ProjectObject[]): ProjectObject[] => objects.map(object => {
      if (object.kind === 'group') return { ...object, children: remap(object.children) };
      if (object.kind === 'repeat') return { ...object, source: remap([object.source])[0]! };
      if (object.kind !== 'plot' || object.plot.datasetId !== dataset.id || !previous) return object;
      const key = (value: string) => dataset.columns.find(column => column.name === previous.columns.find(column => column.key === value)?.name)?.key ?? 'c999999';
      const roles = Object.fromEntries(Object.entries(object.plot.roles).map(([role, value]) => [role, Array.isArray(value) ? value.map(key) : typeof value === 'string' ? key(value) : value]));
      return { ...object, plot: { ...object.plot, roles } };
    });
    await editor.updateData(previous ? current.datasets.map(item => item.id === dataset.id ? dataset : item) : [...current.datasets, dataset], current.dataSources.some(item => item.id === source.id) ? current.dataSources : [...current.dataSources, source], remap(current.objects),
      current.components.map(definition => ({ ...definition, object: remap([definition.object])[0]! })));
    setLeftTab('data');
  };

  // Grid visibility is part of the figure; the toggle reads the figure after pending edits are saved.
  const toggleGrid = () => {
    if (!editorRef.current) return;
    void switchDocument(() => {
      const next = editorRef.current?.getProject() ?? structuredClone(project);
      next.settings.grid.enabled = !next.settings.grid.enabled;
      return next;
    }, false).catch(notifySwitchFailure);
  };

  // The registry's operations, bound to this shell.
  const commandContext: CommandContext = {
    editor: () => editorRef.current,
    newFigure: openNewDialog,
    openProject: requestOpenProject,
    saveProject: exportProject,
    exportSvg,
    exportPng,
    copyPng,
    exportPdf,
    exportCredits,
    undo,
    redo,
    goHome,
    openSettings: () => openSettings(viewRef.current === "editor" ? "editor" : "home"),
    fit: fitToScreen,
    // Steps land on whole percents, so repeated steps reach 50 % or 200 % exactly, without drift.
    zoomBy: (step) => setZoom((current) => Math.min(3, Math.max(0.1, Math.round((current + step) * 100) / 100))),
    toggleGrid,
    setPngScale: (pngExportScale) => setPreferences((current) => ({ ...current, pngExportScale })),
    setPanning,
    showAssets: focusAssetSearch,
    showLayers: () => setTab("layers"),
    showLicensing: () => setTab("licensing"),
    openPalette: () => setCommandPalette((open) => !open),
    openShortcuts: () => setShortcutsDialog(true),
    insertPlot: () => openPlot(),
    importData: () => openData(),
    editPlot: openSelectedPlot,
    insertImage: () => { replacingImage.current = false; imageInputRef.current?.click(); },
    editArtwork: () => openArtworkEditor(),
    openStructure,
    splitRepeat: () => preferencesRef.current.confirmSplitRepeat ? setConfirmingSplit(true) : editorRef.current?.expandSelection(),
    replaceImage: () => { replacingImage.current = true; imageInputRef.current?.click(); },
    openInspector: () => {
      setTab("properties");
      window.requestAnimationFrame(() => document.querySelector<HTMLElement>(".right-panel [role=tab][aria-selected=true]")?.focus());
    },
    nudgeStep: () => preferencesRef.current.nudgeIncrement,
    toggleSmartGuides: () => setPreferences((current) => ({ ...current, smartGuides: !current.smartGuides })),
    setProofView: (proofView) => setPreferences((current) => ({ ...current, proofView })),
    setContextBar: (contextBar) => setPreferences((current) => ({ ...current, contextBar })),
    focusContextBar: () => {
      if (preferencesRef.current.contextBar === "hidden") setPreferences((current) => ({ ...current, contextBar: "auto" }));
      setContextBarFocus((count) => count + 1);
    },
    openExport: () => setExportDialog(true),
    showStyles: () => setLeftTab("styles"),
    toggleRulers: () => setPreferences((current) => ({ ...current, rulers: !current.rulers })),
    addGuide: (axis) => {
      const editor = editorRef.current;
      if (!editor) return;
      const current = editor.getProject();
      const position = Math.round((axis === "x" ? current.document.width : current.document.height) / 2);
      editor.setGuides([...current.guides, { id: "guide-" + globalThis.crypto.randomUUID(), axis, position }], "Add guide");
    },
    clearGuides: () => editorRef.current?.setGuides([], "Clear guides"),
    toggleGuidesLock: () => { const editor = editorRef.current; editor?.setGuidesLocked(!editor.getProject().settings.guidesLocked); },
    takeOver: async () => {
      const id = editorRef.current?.getProject().metadata.id;
      if (!id) return;
      // Ownership is granted only once the other tab has saved and let go; the figure is then read
      // again from storage, so this tab continues from the final saved state.
      if (await writer.takeOver()) await switchDocument(() => storage.loadFigure(id), true);
      else showNotice(uiText("The other tab could not save its edits, so it keeps this figure."));
    },
    insertFigure: insertSavedFigure,
    saveSelectionToLibrary,
    duplicateFigure: () => { const id = editorRef.current?.getProject().metadata.id; if (id) duplicateSavedFigure(id); },
    notify: (message) => showNotice(message),
    onError: (error) => showNotice(error instanceof InputError ? error.message : COMMAND_REASONS.failed),
  };

  // Ownership of the open figure is requested when the editor shows it, a restored session included.
  // It is released only when the page really goes away (pagehide), never on beforeunload, which may be
  // cancelled; a tab that lost the figure reads it again from storage when it regains focus.
  const readOnly = view === "editor" && (draining || writerState === "pending" || writerState === "refused");
  useEffect(() => {
    if (view === "editor") void writer.open(project.metadata.id).catch(() => undefined);
  }, [view, project.metadata.id, writer]);
  useEffect(() => { editorRef.current?.setReadOnly(readOnly); }, [readOnly, editorReady]);
  useEffect(() => {
    const exit = () => writer.releaseOnExit();
    const shown = (event: PageTransitionEvent) => {
      const id = editorRef.current?.getProject().metadata.id;
      if (event.persisted && id) void writer.open(id).catch(() => undefined);
    };
    const focus = () => {
      const id = editorRef.current?.getProject().metadata.id;
      if (!id || writer.state !== "refused" || switchActive.current) return;
      void switchDocument(() => storage.loadFigure(id), true).catch(() => undefined);
    };
    window.addEventListener("pagehide", exit);
    window.addEventListener("pageshow", shown);
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("pagehide", exit);
      window.removeEventListener("pageshow", shown);
      window.removeEventListener("focus", focus);
    };
  }, [writer, switchDocument]);

  // The state every command is evaluated against when it is dispatched, read from live refs, so a
  // palette that closes and dispatches in one call sees the state of that moment. Both this and the
  // rendered state come from commandStateFrom, so every surface shows the reason dispatch would give.
  const liveCommandState = (): CommandState => {
    const editor = editorRef.current;
    const live = editor?.getSelection() ?? null;
    return commandStateFrom({ view: viewRef.current, switching: switchActive.current, editorReady: editorReadyRef.current,
      processing: editorProcessingRef.current, blockingDialog: blockingDialogRef.current },
    { selection: live, canUndo: historyRef.current.canUndo || (editor?.hasUnsavedDraft() ?? false), canRedo: historyRef.current.canRedo,
      hasStyle: editor?.hasStyle() ?? false, keyObject: Boolean(live?.keyObjectId),
      guides: (editor?.getProject().guides.length ?? 0) > 0, guidesLocked: editor?.getProject().settings.guidesLocked ?? false,
      readOnly: viewRef.current === "editor" && (writer.draining || writer.state === "pending" || writer.state === "refused"),
      isolated: (editor?.getIsolation().length ?? 0) > 0 });
  };

  const blockingDialog = Boolean(newDialog || pendingSvg || figureToDelete || artworkTarget || dataDialog || plotDialog || structureDialog || confirmingSplit || exportDialog);
  const commandState = commandStateFrom({ view, switching, editorReady, processing: editorProcessing, blockingDialog },
    { selection, canUndo: historyRef.current.canUndo || (editorRef.current?.hasUnsavedDraft() ?? false), canRedo: historyRef.current.canRedo,
      hasStyle: editorRef.current?.hasStyle() ?? false, keyObject: Boolean(selection?.keyObjectId),
      guides: project.guides.length > 0, guidesLocked: project.settings.guidesLocked, readOnly, isolated: isolation.length > 0 });
  // Inserting a saved figure follows the rules of its command (busy, read-only), as the palette does.
  const canInsertFigure = !readOnly && commandReason(findCommand("command-insert-figure")!, commandState, { id: "figure" }) === null;
  const libraryFigures = (figures ?? []).filter(figure => figure.id !== project.metadata.id && folderOf(folders, figure.id) === LIBRARY_FOLDER)
    .map(figure => ({ id: figure.id, title: figure.title, thumbnail: thumbnails.get(figure.id) }));

  const commandText = (value: CommandText) => {
    if (value.startsWith("data:")) return d(locale, value.slice(5));
    const counted = /^(.*)\|(\d+)$/.exec(value);
    return counted ? uiText(counted[1] as UiKey, { count: Number(counted[2]) })
      : uiText(value as UiKey, { product: product.displayName, scale: exportScale });
  };

  const dispatch = (id: string, params?: Record<string, unknown>, announce = false) => {
    const outcome = executeCommand(id, params, liveCommandState(), commandContext);
    if (!outcome.ok && announce) showNotice(outcome.reason);
    return outcome;
  };
  dispatchRef.current = dispatch;

  const commandSurface: CommandSurface = {
    reason: (id, params) => {
      const command = findCommand(id);
      const reason = command ? commandReason(command, commandState, params) : COMMAND_REASONS.unknown;
      return reason && uiText(reason);
    },
    shortcut: (id) => {
      const binding = findCommand(id)?.shortcuts?.[0];
      return binding && formatShortcut(binding);
    },
    run: (id, params) => { dispatch(id, params); },
  };

  // Disabled commands stay listed with their reason; a refusal at dispatch time is announced.
  const paletteActions: CommandAction[] = COMMANDS
    .filter((command) => command.palette && (command.scope === "app" || view === "editor"))
    .map((command) => {
      const reason = commandReason(command, commandState);
      const binding = command.shortcuts?.[0];
      return {
        id: command.id,
        label: commandText(command.label),
        description: command.description && commandText(command.description),
        group: uiText(COMMAND_GROUP_LABELS[command.group]),
        keywords: command.keywords,
        shortcut: binding && formatShortcut(binding),
        reason: reason && uiText(reason),
        run: () => { dispatch(command.id, undefined, true); },
      };
    });

  const undoGroupControls = useMemo<UndoGroupControls>(() => ({
    begin: (label) => editorRef.current?.beginUndoGroup(label),
    end: (cancel) => editorRef.current?.endUndoGroup(cancel),
  }), []);

  // Committed before any later input event, so dispatch sees the open view and dialogs.
  useLayoutEffect(() => {
    viewRef.current = view;
    blockingDialogRef.current = blockingDialog;
    preferencesRef.current = preferences;
  });

  const sharedFileInput = (
    <><input
      ref={openProjectRef}
      className="visually-hidden"
      type="file"
      accept=".json,.obf.json,application/json"
      onChange={(event) => void openProject(event)}
    /><input ref={imageInputRef} className="visually-hidden" type="file"
      accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/tiff,.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.tif,.tiff" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        const replace = replacingImage.current;
        replacingImage.current = false;
        if (file) void importImageFile(file, undefined, replace);
      }} /></>
  );

  const sharedOverlays = (
    <>
      {newDialog && (
        <NewDocumentDialog
          initialPreset={preferences.defaultPreset}
          onClose={() => setNewDialog(false)}
          onCreateTemplate={(templateId) => {
            void openOrReplaceProject(
              applyPreferences(createTemplateProject(templateId)),
            ).then((opened) => {
              if (!opened) return;
              setNewDialog(false);
              window.requestAnimationFrame(fitToScreen);
            }).catch((error: unknown) => isSaveFailure(error)
              ? notifySwitchFailure(error)
              : showNotice("The template could not be opened; your figure is still available."));
          }}
          onCreate={(preset, width, height, displayUnit) => {
            const next = applyPreferences(
              createProject(preset, { width, height }),
            );
            if (displayUnit) next.document.displayUnit = displayUnit;
            const operation = editorRef.current
              ? replaceProject(next)
              : activateProject(next);
            void operation.then((opened) => {
              if (!opened) return;
              setNewDialog(false);
              window.requestAnimationFrame(fitToScreen);
            }).catch((error: unknown) => isSaveFailure(error)
              ? notifySwitchFailure(error)
              : showNotice("The figure could not be opened."));
          }}
        />
      )}
      {shortcutsDialog && (
        <KeyboardShortcutsDialog onClose={() => setShortcutsDialog(false)} />
      )}
      {commandPalette && (
        <CommandPalette
          actions={paletteActions}
          onClose={() => setCommandPalette(false)}
        />
      )}
      {notice && !artworkTarget && (
        <div className="toast" role="status">
          {d(locale, notice)}
        </div>
      )}
    </>
  );

  const openArtworkEditor = () => {
    try {
      const target = editorRef.current?.getArtworkTarget();
      if (target) setArtworkTarget(target);
    } catch (error) {
      showNotice(error instanceof InputError ? error.message : "This artwork could not be opened for editing.");
    }
  };

  if (!ready) {
    return (
      <main className="app-loading" aria-live="polite">
        <span className="loading-mark" aria-hidden="true" />
        <p>{uiText('Opening {{product}}…', {product: product.displayName})}</p>
      </main>
    );
  }

  // Home and Settings are inert and busy while a switch owns the document, as the editor shell is,
  // and their navigation and storage actions are ignored then (D-4).
  if (view === "home") {
    return (
      <>
        <div style={{ height: "100%" }} inert={switching} aria-busy={switching || undefined}>
          <StartScreen
            autosave={autosaveProject}
            recent={recentProjects.slice(0, preferences.recentProjectCount)}
            onNew={openNewDialog}
            onOpen={requestOpenProject}
            onContinue={() =>
              autosaveProject && void activateProject(autosaveProject).catch(notifySwitchFailure)
            }
            // A recent snapshot opens as decided by content once pending edits are saved (D-5), as a
            // file does, so it never replaces a differing saved figure with its id.
            onOpenRecent={(next) =>
              void switchDocument(() => storage.resolveImport(next)).catch(notifySwitchFailure)
            }
            onRemoveRecent={(projectId) => {
              if (switchActive.current) return;
              void storage.removeRecent(projectId).then(() => {
                refreshFigures();
                return refreshRecent();
              });
            }}
            onCreateTemplate={(templateId) =>
              void activateProject(
                applyPreferences(createTemplateProject(templateId)),
              ).catch(notifySwitchFailure)
            }
            onSettings={() => openSettings("home")}
          />
        </div>
        {sharedFileInput}
        {sharedOverlays}
      </>
    );
  }

  if (view === "settings") {
    return (
      <>
        <div style={{ height: "100%" }} inert={switching} aria-busy={switching || undefined}>
          <SettingsScreen
            initialSection={
              settingsReturnView === "editor" ? "editor" : "general"
            }
            preferences={preferences}
            recentCount={recentProjects.length}
            onBack={() => {
              if (switchActive.current) return;
              if (settingsReturnView === "editor") void activateProject(project).catch(notifySwitchFailure);
              else setView("home");
            }}
            onPreferencesChange={(updates: Partial<AppPreferences>) =>
              setPreferences((current) => ({ ...current, ...updates }))
            }
            onClearRecent={() => {
              if (switchActive.current) return;
              void storage.clearRecent().then(() => {
                refreshFigures();
                return refreshRecent();
              });
            }}
          />
        </div>
        {sharedFileInput}
        {sharedOverlays}
      </>
    );
  }

  return (
    <>
    <div className="app-shell" inert={!editorReady || editorProcessing || Boolean(artworkTarget || dataDialog || plotDialog)} aria-busy={!editorReady || editorProcessing}>
      <ApplicationMenuBar
        locale={locale}
        commands={commandSurface}
        undoLabel={historyRef.current.canUndo && historyRef.current.undoLabel ? commandText(historyRef.current.undoLabel as CommandText) : null}
        redoLabel={historyRef.current.canRedo && historyRef.current.redoLabel ? commandText(historyRef.current.redoLabel as CommandText) : null}
        gridEnabled={project.settings.grid.enabled}
        title={project.metadata.title}
        smartGuides={preferences.smartGuides}
        rulers={preferences.rulers}
        guidesLocked={project.settings.guidesLocked}
        proofView={preferences.proofView}
        contextBar={preferences.contextBar}
      />
      <EditorToolbar
        commands={commandSurface}
        panning={panning}
        exportScale={exportScale}
        insertPlotLabel={d(locale, 'createPlot')}
      />

      <div className="editor-grid" onDoubleClick={event => { if (event.target instanceof HTMLCanvasElement) { if (selection?.kind === 'plot') openSelectedPlot(); else if (selection?.structure) openStructure(); else openArtworkEditor(); } }}>
        <LeftSidebar
          locale={locale}
          tab={leftTab}
          figureCount={figuresFailed ? null : (figures?.length ?? null)}
          onTabChange={setLeftTab}
          assets={
            <Suspense
              fallback={
                <div className="left-panel panel-loading" aria-busy="true">
                  <h2>{localized.assets}</h2>
                  <p>{uiText("Opening scientific asset tools…")}</p>
                </div>
              }
            >
              <AssetsPanel
                active={leftTab === "assets"}
                locale={locale}
                filters={filters}
                setFilters={setFilters}
                onAdd={addAsset}
                onInsertScientific={(kind) => { dispatch("command-add-scientific", { kind }); }}
                onOpenStructure={() => { dispatch("command-structure"); }}
                onDrawBrush={(brush) => { dispatch("command-draw-brush", { brush }); }}
                onCreateChart={() => openPlot()}
                onFile={(event) => void handleSvgFile(event)}
                onRequestFile={
                  isDesktopRuntime() ? () => void importDesktopSvg() : undefined
                }
                onRevealSearch={() => { dispatch("command-search-assets"); }}
                libraryFigures={libraryFigures}
                canInsertFigure={canInsertFigure}
                onInsertFigure={id => { dispatch("command-insert-figure", { id }, true); }}
              />
            </Suspense>
          }
          figures={
            <FiguresPanel
              locale={locale}
              figures={figures}
              failed={figuresFailed}
              currentId={project.metadata.id}
              folders={folders}
              thumbnails={thumbnails}
              canInsert={canInsertFigure}
              onOpen={openSavedFigure}
              onDelete={setFigureToDelete}
              onInsert={id => { dispatch("command-insert-figure", { id }, true); }}
              onDuplicate={duplicateSavedFigure}
              onMove={(id, folder) => { void changeFolders(state => fileFigures(state, [id], folder)); }}
              onCreateFolder={createFigureFolder}
              onRenameFolder={(id, name) => { void changeFolders(state => renameFolder(state, id, name)); }}
              onDeleteFolder={deleteFigureFolder}
            />
          }
          data={<DataPanel project={project} locale={locale} onImport={() => openData()} onPlot={openPlot} onOpen={dataset => openData(dataset, true)} onReplace={dataset => openData(dataset)} onRename={(dataset, name) => { const editor = editorRef.current; if (editor && !switchActive.current) { editor.finishTextEditing(); const current = editor.getProject(); void editor.updateData(current.datasets.map(item => item.id === dataset.id ? { ...item, name } : item), current.dataSources).catch(error => showNotice(error instanceof Error ? error.message : d(locale, 'error'))); } }} onDelete={dataset => { const editor = editorRef.current; if (editor && !switchActive.current) { editor.finishTextEditing(); const current = editor.getProject(); if (datasetPlots(current.objects, dataset.id).length || allPlots(current.objects, current.components).some(plot => plot.plot.datasetId === dataset.id)) return; void editor.updateData(current.datasets.filter(item => item.id !== dataset.id), current.dataSources).catch(error => showNotice(error instanceof Error ? error.message : d(locale, 'error'))); } }} onDrop={file => openData(undefined, false, file)} onError={showNotice} />}
          styles={<StylesPanel project={project} selection={selection} readOnly={readOnly}
            onChange={change => { void editorRef.current?.changeDocument(change).catch(error => showNotice(error instanceof InputError ? error.message : COMMAND_REASONS.failed)); }}
            onInsertInteraction={kind => { dispatch("command-add-interaction", { kind }, true); }}
            onInsertComponent={id => { dispatch("command-insert-component", { id }, true); }} />}
        />
        <WorkspaceCanvas
          project={project}
          zoom={zoom}
          panning={panning}
          canvasRef={canvasRef}
          workspaceRef={workspaceRef}
          onDrop={(event) => void handleDrop(event)}
          onPanStart={onPanStart}
          onPanMove={onPanMove}
          onPanEnd={() => {
            panStart.current = null;
          }}
          onBackgroundChange={(color) => { dispatch("command-set-background", { color }); }}
          onZoomChange={setZoom}
          onFitToScreen={() => { dispatch("command-fit"); }}
          proofView={preferences.proofView}
          rulers={preferences.rulers}
          readOnly={readOnly}
          onGuidesChange={(guides, label) => editorRef.current?.setGuides(guides, label)}
        >
          <ContextBar selection={selection} zoom={zoom} workspaceRef={workspaceRef} canvasRef={canvasRef} commands={commandSurface}
            mode={preferences.contextBar} suppressed={gestureActive || commandState.busy} focusRequest={contextBarFocus}
            editPlotLabel={d(locale, "editPlot")} />
        </WorkspaceCanvas>
        <UndoGroupContext.Provider value={undoGroupControls}>
        <InspectorSidebar
          tab={tab}
          project={project}
          selection={selection}
          layers={layers}
          publication={publication}
          styleLabel={localized.style}
          layersLabel={localized.layers}
          getEditor={() => editorRef.current}
          onTabChange={setTab}
          onExportAttributions={(format) => void exportAttributions(format)}
          commands={commandSurface}
          referencePoint={preferences.referencePoint}
          onReferencePointChange={(referencePoint) => setPreferences((current) => ({ ...current, referencePoint }))}
          constrainProportions={preferences.constrainProportions}
          onConstrainProportionsChange={(constrainProportions) => setPreferences((current) => ({ ...current, constrainProportions }))}
          onEditPlot={openSelectedPlot}
          onUpdatePlot={(plot) => { if (selection?.id) void editorRef.current?.applyPlot(plot, selection.id).catch(error => showNotice(error instanceof Error ? error.message : d(locale, 'error'))); }}
          locale={locale}
          isolation={isolation}
        />
        </UndoGroupContext.Provider>
      </div>

      <EditorStatus
        saveState={saveState}
        selection={selection}
        selectionAssetId={selectionAssetId}
        publication={publication}
        labels={localized}
        onOpenLicensing={() => setTab("licensing")}
        onHome={goHome}
        readoutRef={readoutRef}
        proofLabel={preferences.proofView === "none" ? null : uiText(({ deuteranopia: "Deuteranopia", protanopia: "Protanopia",
          tritanopia: "Tritanopia" } as const)[preferences.proofView])}
        readOnly={readOnly}
        onTakeOver={() => { dispatch("command-take-over", undefined, true); }}
      />
      {exportDialog && (
        <ExportDialog project={project} readOnly={readOnly} onClose={() => setExportDialog(false)}
          regionOf={id => { const editor = editorRef.current; if (!editor) throw new InputError("missing_region", "Open a figure first."); return editor.exportRegion(id); }}
          onExport={settings => void exportWithSettings(settings)} onSelect={selectFinding} />
      )}
      {sharedFileInput}
      {pendingSvg && (
        <SvgMetadataDialog
          pending={pendingSvg}
          onClose={() => setPendingSvg(null)}
          onImport={(asset) => {
            const firstShareAlike = getLicensePolicy(asset.license.id)?.shareAlike && !editorRef.current?.getProject().assets.some(existing => getLicensePolicy(existing.license.id)?.shareAlike);
            void editorRef.current?.addAsset(asset).then((inserted) => {
              if (!inserted) return;
              if (firstShareAlike) showNotice(t('en', "shareAlikeInsertion"));
              setPendingSvg(null);
              setTab("properties");
            }).catch((error: unknown) => {
              showNotice(error instanceof InputError ? error.message : "SVG import failed. Your figure is still open.");
            });
          }}
        />
      )}
      {figureToDelete && (
        <DeleteFigureDialog
          locale={locale}
          title={figureToDelete.title}
          onCancel={() => setFigureToDelete(null)}
          onConfirm={() => deleteSavedFigure(figureToDelete)}
        />
      )}
      {sharedOverlays}
    </div>
    {artworkTarget && <ArtworkEditor target={artworkTarget} onClose={() => setArtworkTarget(null)} onApply={async svg => {
      const editor = editorRef.current;
      if (!editor) throw new InputError("artwork_closed", "Reopen the figure before applying artwork changes.");
      await editor.applyArtworkEdit(artworkTarget, svg);
      showNotice("Artwork updated. You can undo this change in the figure.");
    }} />}
    {dataDialog && <ImportDataDialog locale={locale} existing={dataDialog.dataset} source={project.dataSources.find(source => source.id === dataDialog.dataset?.sourceId)} readOnly={dataDialog.readOnly} initialFile={dataDialog.file} onClose={() => setDataDialog(null)} onApply={async (source, dataset) => {
      await applyDataset(source, dataset, dataDialog.documentId);
    }} />}
    {confirmingSplit && <SplitRepeatDialog onCancel={() => setConfirmingSplit(false)} onConfirm={dontAskAgain => {
      setConfirmingSplit(false);
      if (dontAskAgain) setPreferences(current => ({ ...current, confirmSplitRepeat: false }));
      void editorRef.current?.expandSelection();
    }} />}
    {structureDialog && <StructureDialog target={structureDialog.spec} onClose={() => setStructureDialog(null)} onApply={async (asset, spec) => {
      const editor = editorRef.current;
      if (!editor || switchActive.current || editor.getProject().metadata.id !== structureDialog.documentId) throw new InputError('structure_stale', d(locale, 'error'));
      const done = structureDialog.id ? await editor.updateStructure(structureDialog.id, asset, spec) : await editor.addAsset(asset, undefined, spec);
      if (done) { setStructureDialog(null); setTab('properties'); }
    }} />}
    {plotDialog && <PlotWorkflow project={project} locale={locale} target={plotDialog.target} datasetId={plotDialog.datasetId} onClose={() => setPlotDialog(null)} onApply={async (plot: PlotSpec, data) => {
      const editor = editorRef.current;
      if (!editor || switchActive.current || editor.getProject().metadata.id !== plotDialog.documentId) throw new InputError('plot_stale', d(locale, 'error'));
      await editor.applyPlot(plot, plotDialog.target?.id, data); setTab('properties');
    }} />}
    </>
  );
}
