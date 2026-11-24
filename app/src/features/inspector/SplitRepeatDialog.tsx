import { useRef, useState } from "react";
import { useDialogBehavior } from "../../components/dialogs/useDialogBehavior";
import { uiText } from "../../i18n/runtime";

interface SplitRepeatDialogProps {
  onCancel: () => void;
  onConfirm: (dontAskAgain: boolean) => void;
}

/** Confirms splitting a repeat, which can be undone but not turned back into a repeat; Cancel takes the initial focus. */
export function SplitRepeatDialog({ onCancel, onConfirm }: SplitRepeatDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const [dontAskAgain, setDontAskAgain] = useState(false);
  useDialogBehavior(dialogRef, onCancel);
  return (
    <div className="dialog-backdrop" role="presentation">
      <section ref={dialogRef} className="dialog confirm-dialog" role="alertdialog" aria-modal="true"
        aria-labelledby="split-repeat-title" aria-describedby="split-repeat-description">
        <div className="dialog-header">
          <h2 id="split-repeat-title">{uiText("Split into separate objects?")}</h2>
        </div>
        <p id="split-repeat-description" className="dialog-copy">
          {uiText("Each copy becomes its own object. You can no longer change the spacing or count, or bend, extend and erase a brush drawing. Undo (Cmd+Z) brings it back.")}
        </p>
        <label className="confirm-check">
          <input type="checkbox" checked={dontAskAgain} onChange={event => setDontAskAgain(event.target.checked)} />
          {uiText("Don't ask me again")}
        </label>
        <div className="dialog-actions">
          <button className="button" type="button" onClick={onCancel}>{uiText("Cancel")}</button>
          <button className="button primary" type="button" onClick={() => onConfirm(dontAskAgain)}>{uiText("Split")}</button>
        </div>
      </section>
    </div>
  );
}
