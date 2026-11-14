import { z } from "zod";
import { InputError } from "../security/input";

// Folders organise saved figures; they are not figure content. One record beside the figure library
// holds every folder and which folder each figure is filed in, so moving a figure never edits it, never
// adds an undo step and never changes its file. A figure is in at most one folder; one that is in
// none is Unfiled. The Library folder always exists: its figures are the parts kept for reuse.
export const FOLDERS_KEY = "openrender:figure-folders:v1";
export const LIBRARY_FOLDER = "library";
export const FOLDER_LIMITS = Object.freeze({ folders: 100, name: 64, members: 10_000 });

const folderId = z.string().regex(/^folder-[0-9a-f-]{36}$/);
const folderName = z.string().min(1).max(FOLDER_LIMITS.name).refine(name => name.trim() === name && !/[\u0000-\u001f\u007f]/.test(name));
const foldersSchema = z.object({
  version: z.literal(1),
  folders: z.array(z.object({ id: folderId, name: folderName }).strict()).max(FOLDER_LIMITS.folders),
  members: z.record(z.string().min(1).max(128), z.union([folderId, z.literal(LIBRARY_FOLDER)])),
}).strict();

export type FolderState = z.infer<typeof foldersSchema>;
export interface Folder { id: string; name: string }

export const emptyFolders = (): FolderState => ({ version: 1, folders: [], members: {} });

/**
 * The stored folders, or none when the record is missing or unreadable. Filings to a folder that
 * no longer exists are dropped, so such a figure shows as Unfiled.
 */
export function parseFolders(value: unknown): FolderState {
  const parsed = foldersSchema.safeParse(value);
  if (!parsed.success || new Set(parsed.data.folders.map(folder => folder.id)).size !== parsed.data.folders.length) return emptyFolders();
  const known = new Set<string>([LIBRARY_FOLDER, ...parsed.data.folders.map(folder => folder.id)]);
  const members: Record<string, string> = Object.create(null);
  for (const [figure, folder] of Object.entries(parsed.data.members).slice(0, FOLDER_LIMITS.members))
    if (known.has(folder)) members[figure] = folder;
  return { version: 1, folders: parsed.data.folders, members };
}

/** The folder a figure is filed in, or null for Unfiled. */
export const folderOf = (state: FolderState, figureId: string): string | null =>
  Object.hasOwn(state.members, figureId) ? state.members[figureId]! : null;

const cleanName = (name: string) => {
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, FOLDER_LIMITS.name).trim();
  if (!clean) throw new InputError("folder_name", "A folder needs a name.");
  return clean;
};
const known = (state: FolderState, id: string) => id === LIBRARY_FOLDER || state.folders.some(folder => folder.id === id);
const withMembers = (state: FolderState, members: Record<string, string>): FolderState => {
  if (Object.keys(members).length > FOLDER_LIMITS.members) throw new InputError("folder_limit", "Too many figures are filed in folders.");
  return { ...state, members };
};
const membersCopy = (state: FolderState): Record<string, string> => Object.assign(Object.create(null), state.members);

export function createFolder(state: FolderState, name: string, id = `folder-${globalThis.crypto.randomUUID()}`): FolderState {
  if (state.folders.length >= FOLDER_LIMITS.folders) throw new InputError("folder_limit", `At most ${FOLDER_LIMITS.folders} folders can be created.`);
  return { ...state, folders: [...state.folders, { id, name: cleanName(name) }] };
}

export function renameFolder(state: FolderState, id: string, name: string): FolderState {
  if (!state.folders.some(folder => folder.id === id)) throw new InputError("missing_folder", "This folder no longer exists.");
  return { ...state, folders: state.folders.map(folder => folder.id === id ? { ...folder, name: cleanName(name) } : folder) };
}

/** Removes a folder; the figures filed in it become Unfiled, and none is deleted. */
export function deleteFolder(state: FolderState, id: string): FolderState {
  const members = membersCopy(state);
  for (const [figure, folder] of Object.entries(members)) if (folder === id) delete members[figure];
  return withMembers({ ...state, folders: state.folders.filter(folder => folder.id !== id) }, members);
}

/** Files `figureIds` in `folder`, or makes them Unfiled with null. */
export function fileFigures(state: FolderState, figureIds: readonly string[], folder: string | null): FolderState {
  if (folder !== null && !known(state, folder)) throw new InputError("missing_folder", "This folder no longer exists.");
  const members = membersCopy(state);
  for (const id of figureIds) {
    if (folder === null) delete members[id];
    else members[id] = folder;
  }
  return withMembers(state, members);
}

/** Forgets a deleted figure's filing. */
export const forgetFigure = (state: FolderState, figureId: string): FolderState => fileFigures(state, [figureId], null);
