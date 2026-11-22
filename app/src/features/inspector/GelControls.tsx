import { useEffect, useState } from "react";
import type { GelSpec } from "../../domain/project/schema";
import { uiText } from "../../i18n/runtime";

const lanesText = (spec: GelSpec) => spec.lanes.map(lane => `${lane.label}: ${lane.bands}`).join("\n");

/** One lane per line, "label: sizes"; a line without a colon is a lane label with no bands. */
export function parseLanes(text: string): GelSpec["lanes"] {
  return text.split("\n").map(line => line.trim()).filter(Boolean).slice(0, 24).map(line => {
    const at = line.indexOf(":");
    return at < 0 ? { label: line.slice(0, 24), bands: "" } : { label: line.slice(0, at).trim().slice(0, 24), bands: line.slice(at + 1).trim().slice(0, 400) };
  });
}

/** A gel's settings: ladder, look, ladder sizes and lanes of bands. Each change redraws the gel. */
export function GelControls({ spec, disabled, onChange }: { spec: GelSpec; disabled: boolean; onChange: (spec: GelSpec) => void }) {
  const [draft, setDraft] = useState(lanesText(spec));
  useEffect(() => setDraft(lanesText(spec)), [spec]);
  const commitLanes = () => { const lanes = parseLanes(draft); if (JSON.stringify(lanes) !== JSON.stringify(spec.lanes)) onChange({ ...spec, lanes }); };
  return <fieldset className="gel-controls" disabled={disabled}>
    <legend>{uiText("Gel settings")}</legend>
    <label>{uiText("Ladder")}<select value={spec.ladder} onChange={event => onChange({ ...spec, ladder: event.currentTarget.value as GelSpec["ladder"] })}>
      <option value="1kb">{uiText("1 kb ladder")}</option><option value="100bp">{uiText("100 bp ladder")}</option><option value="none">{uiText("No ladder")}</option>
    </select></label>
    <label>{uiText("Look")}<select value={spec.look} onChange={event => onChange({ ...spec, look: event.currentTarget.value as GelSpec["look"] })}>
      <option value="stained">{uiText("Stained (light bands)")}</option><option value="inverted">{uiText("Inverted (dark bands)")}</option>
    </select></label>
    <label className="gel-check"><input type="checkbox" checked={spec.sizeLabels} onChange={event => onChange({ ...spec, sizeLabels: event.currentTarget.checked })} />{uiText("Ladder sizes")}</label>
    <label>{uiText("Lanes")}<textarea rows={Math.min(10, Math.max(4, spec.lanes.length + 1))} value={draft} spellCheck={false}
      onChange={event => setDraft(event.currentTarget.value)} onBlur={commitLanes} /></label>
    <p className="artwork-hint">{uiText("One lane per line: label, then band sizes in bp. Add :0.4 to a size for a fainter band.")}</p>
    <p className="artwork-hint">{uiText("Changing these redraws the gel; edits made to its parts are replaced.")}</p>
  </fieldset>;
}
