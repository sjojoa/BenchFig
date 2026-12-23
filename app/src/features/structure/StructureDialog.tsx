import { FlipVertical2, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from "react";
import { IconButton } from "../../components/ui/IconButton";
import { useDialogBehavior } from "../../components/dialogs/useDialogBehavior";
import type { ProjectAsset } from "../../domain/assets/schema";
import type { StructureSpec } from "../../domain/project/schema";
import { InputError } from "../../domain/security/input";
import { isPdbId, parsePdb, parseStructure, STRUCTURE_LIMITS, type Structure } from "../../domain/scientific/structure";
import { structureAsset } from "../../domain/scientific/structureAsset";
import { chainsOf, parseHighlights, principalRotation, renderStructure, structureParts, turn } from "../../domain/scientific/structureSvg";
import { uiText } from "../../i18n/runtime";

type Source = StructureSpec["source"];
type OpmState = "none" | "loading" | "ready" | "missing";

// In OPM's coordinates the membrane normal is z. This view looks along it sideways, z up: the membrane level across the page.
const SIDE_VIEW = [1, 0, 0, 0, 0, 1, 0, -1, 0];

const defaultSpec = (structure: Structure, source: Source): StructureSpec => ({
  kind: "structure", source, style: "surface", color: chainsOf(structure).length > 1 ? "chain" : "rainbow", colors: {}, highlights: "",
  hidden: [], ligands: true, outline: true, toScale: true,
  // A file from OPM is already placed in its membrane.
  ...(structure.membrane ? { membrane: true, rotation: SIDE_VIEW } : { rotation: principalRotation(structure) }),
});

const message = (error: unknown) => (error instanceof InputError ? error.message : uiText("This structure could not be read."));

/** Loads a structure from the PDB or a local file, shows it to turn and style, and inserts or redraws its drawing. */
export function StructureDialog({ target, onClose, onApply }: {
  target?: StructureSpec;
  onClose: () => void;
  onApply: (asset: ProjectAsset, spec: StructureSpec) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogBehavior(dialogRef, onClose);
  const [code, setCode] = useState(target?.source.kind === "pdb" ? target.source.id : "");
  const [structure, setStructure] = useState<Structure | null>(null);
  const [spec, setSpec] = useState<StructureSpec | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [highlights, setHighlights] = useState(target?.highlights ?? "");
  // ChimeraX atom specs of what is drawn, committed when their box loses focus (each change redraws).
  const [show, setShow] = useState(target?.show ?? "");
  const [hide, setHide] = useState(target?.hide ?? "");
  // The same entry as OPM places it in its membrane, fetched alongside the PDB entry.
  const [opm, setOpm] = useState<Structure | null>(null);
  const [opmState, setOpmState] = useState<OpmState>("none");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  const load = (text: string, source: Source) => {
    const next = parseStructure(text);
    setStructure(next);
    setOpm(null);
    setOpmState("none");
    // Redrawing a placed structure keeps its view and colours; a new entry starts from its own defaults.
    setSpec(target ? { ...target, source } : defaultSpec(next, source));
    setHighlights(target?.highlights ?? "");
    setShow(target?.show ?? "");
    setHide(target?.hide ?? "");
    setError("");
    return next;
  };

  const fetchOpm = async (id: string, entry: Structure) => {
    setOpmState("loading");
    try {
      const response = await fetch(`https://opm-assets.storage.googleapis.com/pdb/${id.toLowerCase()}.pdb`, { credentials: "omit", referrerPolicy: "no-referrer" });
      if (!response.ok || Number(response.headers.get("content-length") ?? 0) > STRUCTURE_LIMITS.bytes) throw new Error("missing");
      const placed = parsePdb(await response.text());
      if (!placed.membrane) throw new Error("missing");
      // OPM's turned coordinates and membrane, with the PDB entry's title and citation.
      setOpm({ ...entry, atoms: placed.atoms, membrane: placed.membrane, helices: placed.helices.length ? placed.helices : entry.helices, sheets: placed.sheets.length ? placed.sheets : entry.sheets });
      setOpmState("ready");
    } catch {
      setOpmState("missing");
      // A placed structure drawn in its membrane can no longer be: show it without, and say why.
      setSpec(current => (current?.membrane && !entry.membrane ? { ...current, membrane: false, rotation: principalRotation(entry) } : current));
      if (target?.membrane) setError(uiText("The OPM membrane database did not answer, so the structure is shown without its membrane."));
    }
  };

  const fetchEntry = async (raw: string) => {
    const id = raw.trim().toUpperCase();
    if (!isPdbId(id)) { setError(uiText("A PDB ID is four characters, a digit then three letters or digits (for example 1EMA).")); return; }
    setBusy(true);
    try {
      const response = await fetch(`https://files.rcsb.org/download/${id}.cif`, { credentials: "omit", referrerPolicy: "no-referrer" });
      if (response.status === 404) throw new InputError("structure_missing", uiText("There is no PDB entry {{id}}.", { id }));
      if (!response.ok) throw new InputError("structure_fetch", uiText("The PDB did not answer. Check the connection and try again."));
      if (Number(response.headers.get("content-length") ?? 0) > STRUCTURE_LIMITS.bytes) throw new InputError("structure_too_large", uiText("This structure file is too large."));
      const entry = load(await response.text(), { kind: "pdb", id });
      void fetchOpm(id, entry);
    } catch (caught) {
      setError(caught instanceof TypeError ? uiText("The PDB could not be reached. Check the connection, or open a downloaded file instead.") : message(caught));
    } finally { setBusy(false); }
  };

  const openFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (file.size > STRUCTURE_LIMITS.bytes) { setError(uiText("This structure file is too large.")); return; }
    setBusy(true);
    try { load(await file.text(), { kind: "file", name: file.name.slice(0, 256) }); } catch (caught) { setError(message(caught)); } finally { setBusy(false); }
  };

  // A placed PDB structure is fetched again to be redrawn; a local file has to be opened again.
  useEffect(() => { if (target?.source.kind === "pdb") void fetchEntry(target.source.id); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // In its membrane, the structure is drawn from OPM's coordinates (or from an OPM file that was opened).
  const placed = structure?.membrane ? structure : opm;
  const shown = spec?.membrane ? placed : structure;
  const rendered = useMemo(() => {
    if (!shown || !spec) return null;
    try { return renderStructure(shown, spec); } catch (caught) { return { error: message(caught) }; }
  }, [shown, spec]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !rendered || "error" in rendered) return;
    const frame = requestAnimationFrame(() => {
      const ratio = window.devicePixelRatio || 1, { width, height } = canvas.getBoundingClientRect();
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      const context = canvas.getContext("2d")!;
      const { box } = rendered, scale = Math.min((width - 24) / box.width, (height - 24) / box.height);
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * (width / 2 - (box.x + box.width / 2) * scale), ratio * (height / 2 - (box.y + box.height / 2) * scale));
      context.lineCap = "round"; context.lineJoin = "round";
      for (const op of rendered.ops) {
        const path = new Path2D(op.d);
        if (op.fill) { context.fillStyle = op.fill; context.fill(path); }
        if (op.stroke) { context.strokeStyle = op.stroke; context.lineWidth = op.width; context.stroke(path); }
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [rendered]);

  const set = (change: Partial<StructureSpec>) => setSpec(current => (current ? { ...current, ...change } : current));
  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => { drag.current = { x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId); };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.x, dy = event.clientY - drag.current.y;
    drag.current = { x: event.clientX, y: event.clientY };
    setSpec(current => (current ? { ...current, rotation: turn(current.rotation, dx * 0.01, dy * 0.01) } : current));
  };

  const apply = async () => {
    if (!shown || !spec) return;
    // The highlights box may not have been committed yet (its blur and this click arrive together).
    const final = { ...spec, highlights: highlights.slice(0, 4000), show: show.slice(0, 4000), hide: hide.slice(0, 4000) };
    setBusy(true);
    try { await onApply(structureAsset(shown, final, renderStructure(shown, final).svg), final); } catch (caught) { setError(message(caught)); setBusy(false); }
  };

  const chains = structure ? chainsOf(structure) : [];
  const unread = highlights.split("\n").filter(line => line.trim()).slice(0, 64).length - parseHighlights(highlights).length;
  const parts = structure && spec ? structureParts(structure, spec) : [];
  const fileHint = target?.source.kind === "file" && !structure;
  return (
    <div className="dialog-backdrop" role="presentation">
      <div ref={dialogRef} className="dialog structure-dialog" role="dialog" aria-modal="true" aria-labelledby="structure-title">
        <div className="dialog-header">
          <h2 id="structure-title">{target ? uiText("Edit structure") : uiText("Protein structure")}</h2>
          <IconButton label={uiText("Close dialog")} onClick={onClose}><X /></IconButton>
        </div>
        <form className="structure-source" onSubmit={event => { event.preventDefault(); void fetchEntry(code); }}>
          <label>{uiText("PDB ID")}<input value={code} maxLength={4} placeholder="1EMA" spellCheck={false} onChange={event => setCode(event.currentTarget.value)} /></label>
          <button type="submit" className="button" disabled={busy}>{uiText("Load")}</button>
          <label className="button">{uiText("Open file…")}<input type="file" accept=".cif,.mmcif,.pdb,.ent,.txt" hidden onChange={event => void openFile(event)} /></label>
        </form>
        <p className="artwork-hint">{uiText("Loading contacts files.rcsb.org and the OPM membrane database (opm-assets.storage.googleapis.com) with only the ID you type. Files you open stay on this computer.")}</p>
        {fileHint && target?.source.kind === "file" && <p className="notice info">{uiText("Open {{name}} again to redraw this structure.", { name: target.source.name })}</p>}
        {error && <p className="notice warning" role="alert">{error}</p>}
        {busy && !structure && <p className="artwork-hint" aria-live="polite">{uiText("Loading…")}</p>}
        {structure && spec && <div className="structure-body">
          <div className="structure-preview">
            <p className="structure-title" title={structure.title}>{spec.source.kind === "pdb" ? spec.source.id : spec.source.name}{structure.title ? ` · ${structure.title}` : ""}</p>
            <canvas ref={canvasRef} aria-label={uiText("Structure preview. Drag to turn it.")} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
              onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
            {rendered && "error" in rendered && <p className="notice warning">{rendered.error}</p>}
            <div className="structure-view-actions">
              <span className="artwork-hint">{uiText("Drag to turn it.")}</span>
              <button type="button" className="button" onClick={() => set({ rotation: turn(spec.rotation, Math.PI / 2, 0) })}>{uiText("Turn 90°")}</button>
              <button type="button" className="button" title={uiText("Turn it upside down, membrane and all")} onClick={() => set({ rotation: turn(spec.rotation, 0, Math.PI) })}><FlipVertical2 size={14} />{uiText("Flip")}</button>
              <button type="button" className="button" onClick={() => set({ rotation: spec.membrane ? SIDE_VIEW : principalRotation(structure) })}><RotateCcw size={14} />{uiText("Reset view")}</button>
            </div>
          </div>
          <div className="structure-controls">
            <label>{uiText("Style")}<select value={spec.style} onChange={event => set({ style: event.currentTarget.value as StructureSpec["style"] })}>
              <option value="surface">{uiText("Surface (ligands as ball and stick)")}</option><option value="cartoon">{uiText("Cartoon")}</option><option value="spheres">{uiText("Spheres (space-filling)")}</option><option value="sticks">{uiText("Ball and stick")}</option>
            </select></label>
            <label>{uiText("Colour by")}<select value={spec.color} onChange={event => set({ color: event.currentTarget.value as StructureSpec["color"] })}>
              <option value="chain">{uiText("Chain")}</option><option value="rainbow">{uiText("Rainbow (N to C)")}</option><option value="secondary">{uiText("Helix, strand and loop")}</option>
              <option value="element">{uiText("Element")}</option><option value="single">{uiText("One colour")}</option>
            </select></label>
            {parts.length > 0 && <fieldset className="color-families">
              <legend>{uiText("Part colours")}</legend>
              {parts.slice(0, 40).map(part => <label key={part.key} className="color-family">
                <input type="color" value={part.color} aria-label={`${uiText("Part colours")}: ${part.label}`}
                  onChange={event => set({ colors: { ...spec.colors, [part.key]: event.currentTarget.value } })} />
                <span>{part.label}</span><code>{part.color}</code>
              </label>)}
              {Object.keys(spec.colors).length > 0 && <button type="button" className="button" onClick={() => set({ colors: {} })}>{uiText("Reset colours")}</button>}
            </fieldset>}
            <label>{uiText("Highlight residues")}<textarea rows={3} value={highlights} spellCheck={false} placeholder="/A:64-68 #2ca02c"
              onChange={event => setHighlights(event.currentTarget.value)} onBlur={() => set({ highlights: highlights.slice(0, 4000) })} /></label>
            <p className="artwork-hint">{uiText("One per line: a ChimeraX atom spec and a colour, for example /A:64-68 #2ca02c or :HEM #ff8000.")}</p>
            {unread > 0 && <p className="notice warning">{uiText("{{count}} highlight lines could not be read.", { count: unread })}</p>}
            <label>{uiText("Show")}<input value={show} spellCheck={false} placeholder="protein | :HEM" maxLength={4000}
              onChange={event => setShow(event.currentTarget.value)} onBlur={() => set({ show: show.slice(0, 4000) })} /></label>
            <label>{uiText("Hide")}<input value={hide} spellCheck={false} placeholder="/B,C | :1-20" maxLength={4000}
              onChange={event => setHide(event.currentTarget.value)} onBlur={() => set({ hide: hide.slice(0, 4000) })} /></label>
            <p className="artwork-hint">{uiText("ChimeraX atom specs: /A chains, :10-50 or :HEM residues, and protein, ligand, ions, helix, strand, coil. Combine with ~ (not), & (and), | (or) and brackets. A blank Show draws everything.")}</p>
            <label className="gel-check"><input type="checkbox" checked={Boolean(spec.membrane)} disabled={!placed}
              onChange={event => set({ membrane: event.currentTarget.checked, rotation: event.currentTarget.checked ? SIDE_VIEW : principalRotation(structure) })} />{uiText("Place in membrane (OPM)")}</label>
            <p className="artwork-hint" aria-live="polite">{placed ? uiText("Lipids are drawn where OPM places the membrane, and turn and move with the protein.")
              : opmState === "loading" ? uiText("Checking the OPM membrane database…") : opmState === "missing" ? uiText("OPM has no membrane position for this entry.")
              : uiText("Load a PDB entry, or open a file from OPM, to place it in its membrane.")}</p>
            {spec.membrane && <label className="gel-check"><input type="checkbox" checked={Boolean(spec.lipidsOverProtein)} onChange={event => set({ lipidsOverProtein: event.currentTarget.checked })} />{uiText("Keep lipids in front of the protein")}</label>}
            <label className="gel-check"><input type="checkbox" checked={spec.toScale !== false} onChange={event => set({ toScale: event.currentTarget.checked })} />{uiText("To scale with other structures")}</label>
            <p className="artwork-hint">{uiText("Drawn at the same ångström scale as the figure's other to-scale structures, so their sizes can be compared.")}</p>
            <label className="gel-check"><input type="checkbox" checked={spec.outline} onChange={event => set({ outline: event.currentTarget.checked })} />{uiText("Outline")}</label>
            <label className="gel-check"><input type="checkbox" checked={spec.ligands} onChange={event => set({ ligands: event.currentTarget.checked })} />{uiText("Ligands and cofactors")}</label>
            {chains.length > 1 && <fieldset className="structure-chains">
              <legend>{uiText("Chains shown")}</legend>
              {chains.slice(0, 200).map(chain => <label key={chain} className="gel-check"><input type="checkbox" checked={!spec.hidden.includes(chain)}
                onChange={event => set({ hidden: event.currentTarget.checked ? spec.hidden.filter(item => item !== chain) : [...spec.hidden, chain].slice(0, 500) })} />{chain}</label>)}
            </fieldset>}
          </div>
        </div>}
        <p className="artwork-hint">{uiText("The structure is drawn as vector shapes to scale, and scales only as a whole: its parts keep their true sizes.")}</p>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>{uiText("Cancel")}</button>
          <button type="button" className="button primary" disabled={busy || !rendered || "error" in rendered} onClick={() => void apply()}>
            {target ? uiText("Update structure") : uiText("Insert structure")}</button>
        </div>
      </div>
    </div>
  );
}
