import { uiText, translateText } from "../../i18n/runtime";
import { X } from "lucide-react";
import { Fragment, useRef } from "react";
import { IconButton } from "../ui/IconButton";
import { useDialogBehavior } from "./useDialogBehavior";
import { COMMANDS, isApplePlatform, shortcutKeys } from "../../editor/commands";

interface KeyboardShortcutsDialogProps {
  onClose: () => void;
}

// Generated from the command registry, so every row is a binding the editor actually handles.
const shortcutCommands = COMMANDS.filter((command) => command.shortcuts?.length);

export function KeyboardShortcutsDialog({
  onClose,
}: KeyboardShortcutsDialogProps) {
  const dialogRef = useRef<HTMLElement>(null);
  useDialogBehavior(dialogRef, onClose);
  const apple = isApplePlatform();
  return (
    <div className="dialog-backdrop" role="presentation">
      <section
        ref={dialogRef}
        className="dialog shortcuts-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
      >
        <div className="dialog-header">
          <div>
            <h2 id="shortcuts-title">{uiText("Keyboard shortcuts")}</h2>
          </div>
          <IconButton label={uiText("Close dialog")} onClick={onClose}>
            <X />
          </IconButton>
        </div>
        <dl className="shortcut-list">
          {shortcutCommands.map((command) => (
            <div key={command.id} data-command={command.id}>
              <dt>{translateText(command.label)}</dt>
              <dd>
                {command.shortcuts!.map((shortcut, index) => (
                  <Fragment key={index}>
                    {index > 0 && " / "}
                    {shortcutKeys(shortcut, apple).map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </Fragment>
                ))}
              </dd>
            </div>
          ))}
        </dl>
        <div className="dialog-actions">
          <button className="button primary" type="button" onClick={onClose}>{uiText("Done")}</button>
        </div>
      </section>
    </div>
  );
}
