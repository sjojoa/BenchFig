import { uiText } from "../i18n/runtime";
import { LanguagePicker } from "../i18n/LanguageProvider";
import { localePath } from '../i18n/registry';
import { product } from "../product";
import { Settings } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { CommandSurface } from "../editor/commands";
import { PROOF_VIEWS, type ContextBarMode, type ProofView } from "../domain/preferences/preferences";
import type { UiKey } from "../i18n/runtime";
import { Brand } from "./Brand";
import { t, type Locale } from "../i18n/messages";

interface MenuActionProps {
  children: ReactNode;
  commands: CommandSurface;
  /** The registry command this item dispatches. */
  command: string;
  params?: Record<string, unknown>;
  /** A checkbox or radio item reports its state. */
  checked?: { role: "menuitemcheckbox" | "menuitemradio"; value: boolean };
}

// Enablement, the disabled reason and the shortcut all come from the command registry.
function MenuAction({
  children,
  commands,
  command,
  params,
  checked,
}: MenuActionProps) {
  const reason = commands.reason(command, params);
  const shortcut = commands.shortcut(command);
  return (
    <button
      type="button"
      role={checked?.role ?? "menuitem"}
      aria-checked={checked?.value}
      disabled={reason !== null}
      title={reason ?? undefined}
      aria-description={reason ?? undefined}
      onClick={(event) => {
        commands.run(command, params);
        event.currentTarget.closest("details")?.removeAttribute("open");
      }}
    >
      <span>{children}</span>
      {shortcut && <kbd>{shortcut}</kbd>}
    </button>
  );
}

interface ApplicationMenuBarProps {
  locale: Locale;
  commands: CommandSurface;
  /** The translated names of the steps Undo and Redo would revert and restore. */
  undoLabel: string | null;
  redoLabel: string | null;
  gridEnabled: boolean;
  title: string;
  smartGuides: boolean;
  rulers: boolean;
  guidesLocked: boolean;
  proofView: ProofView;
  contextBar: ContextBarMode;
}

const PROOF_LABELS: Record<ProofView, UiKey> = {
  none: "Normal vision", deuteranopia: "Deuteranopia", protanopia: "Protanopia", tritanopia: "Tritanopia",
};

export function ApplicationMenuBar({
  locale,
  commands,
  undoLabel,
  redoLabel,
  gridEnabled,
  title,
  smartGuides,
  rulers,
  guidesLocked,
  proofView,
  contextBar,
}: ApplicationMenuBarProps) {
  const menuRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const closeMenus = () =>
      menuRef.current
        ?.querySelectorAll("details[open]")
        .forEach((menu) => menu.removeAttribute("open"));
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) closeMenus();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return (
    <nav
      ref={menuRef}
      className="application-menu-bar"
      aria-label={uiText("Application menu")}
    >
      <button
        className="menu-brand"
        type="button"
        aria-label={uiText('{{product}} Home', {product: product.displayName})}
        onClick={() => commands.run("command-home")}
      >
        <Brand compact />
      </button>
      <details className="app-menu" name="application-menu">
        <summary>{uiText("File")}</summary>
        <div role="menu">
          <MenuAction commands={commands} command="command-new-figure">{uiText("New figure")}</MenuAction>
          <MenuAction commands={commands} command="command-open-project">{uiText("Open project…")}</MenuAction>
          <MenuAction commands={commands} command="command-save-project">{uiText("Save project")}</MenuAction>
          <span className="menu-divider" role="separator" />
          <MenuAction commands={commands} command="command-export-svg">{uiText("Export SVG…")}</MenuAction>
          <MenuAction commands={commands} command="command-export-png">{uiText("Export PNG…")}</MenuAction>
          <MenuAction commands={commands} command="command-export-pdf">{uiText("Export PDF…")}</MenuAction>
          <MenuAction commands={commands} command="command-export-credits">{t(locale, "exportCredits")}</MenuAction>
          <MenuAction commands={commands} command="command-export-dialog">{uiText("Export…")}</MenuAction>
          <span className="menu-divider" role="separator" />
          <MenuAction commands={commands} command="command-home">{uiText("Home")}</MenuAction>
          <MenuAction commands={commands} command="command-home">{uiText("Exit")}</MenuAction>
        </div>
      </details>
      <details className="app-menu" name="application-menu">
        <summary>{uiText("Edit")}</summary>
        <div role="menu">
          <MenuAction commands={commands} command="command-undo">
            {undoLabel ? uiText("Undo {{action}}", {action: undoLabel}) : uiText("Undo")}
          </MenuAction>
          <MenuAction commands={commands} command="command-redo">
            {redoLabel ? uiText("Redo {{action}}", {action: redoLabel}) : uiText("Redo")}
          </MenuAction>
          <span className="menu-divider" role="separator" />
          <MenuAction commands={commands} command="command-cut">{uiText("Cut")}</MenuAction>
          <MenuAction commands={commands} command="command-copy">{uiText("Copy")}</MenuAction>
          <MenuAction commands={commands} command="command-paste">{uiText("Paste")}</MenuAction>
          <MenuAction commands={commands} command="command-paste-in-place">{uiText("Paste in place")}</MenuAction>
          <MenuAction commands={commands} command="command-paste-front">{uiText("Paste in front")}</MenuAction>
          <MenuAction commands={commands} command="command-paste-behind">{uiText("Paste behind")}</MenuAction>
          <MenuAction commands={commands} command="command-enter-group">{uiText("Edit inside group")}</MenuAction>
          <MenuAction commands={commands} command="command-exit-group">{uiText("Leave group")}</MenuAction>
          <MenuAction commands={commands} command="command-make-component">{uiText("Make component")}</MenuAction>
          <MenuAction commands={commands} command="command-detach-instance">{uiText("Detach instance")}</MenuAction>
          <MenuAction commands={commands} command="command-make-repeat" params={{ kind: "linear" }}>{uiText("Repeat in a row")}</MenuAction>
          <MenuAction commands={commands} command="command-make-repeat" params={{ kind: "grid" }}>{uiText("Repeat in a grid")}</MenuAction>
          <MenuAction commands={commands} command="command-make-repeat" params={{ kind: "radial" }}>{uiText("Repeat in a circle")}</MenuAction>
          <MenuAction commands={commands} command="command-expand-repeat">{uiText("Split into separate objects")}</MenuAction>
          <MenuAction commands={commands} command="command-select-all">{uiText("Select all")}</MenuAction>
          <MenuAction commands={commands} command="command-duplicate">{uiText("Duplicate")}</MenuAction>
          <MenuAction commands={commands} command="command-delete">{uiText("Delete")}</MenuAction>
          <span className="menu-divider" role="separator" />
          <MenuAction commands={commands} command="command-copy-style">{uiText("Copy style")}</MenuAction>
          <MenuAction commands={commands} command="command-paste-style">{uiText("Paste style")}</MenuAction>
        </div>
      </details>
      <details className="app-menu" name="application-menu">
        <summary>{uiText("View")}</summary>
        <div role="menu">
          <MenuAction commands={commands} command="command-fit">{uiText("Fit to screen")}</MenuAction>
          <MenuAction commands={commands} command="command-zoom-in">{uiText("Zoom in")}</MenuAction>
          <MenuAction commands={commands} command="command-zoom-out">{uiText("Zoom out")}</MenuAction>
          <MenuAction commands={commands} command="command-toggle-grid">
            {gridEnabled ? uiText("Hide grid") : uiText("Show grid")}
          </MenuAction>
          <MenuAction commands={commands} command="command-toggle-smart-guides" checked={{ role: "menuitemcheckbox", value: smartGuides }}>
            {uiText("Smart guides")}
          </MenuAction>
          <MenuAction commands={commands} command="command-toggle-rulers" checked={{ role: "menuitemcheckbox", value: rulers }}>
            {uiText("Show rulers")}
          </MenuAction>
          <MenuAction commands={commands} command="command-lock-guides" checked={{ role: "menuitemcheckbox", value: guidesLocked }}>
            {uiText("Lock guides")}
          </MenuAction>
          <MenuAction commands={commands} command="command-clear-guides">{uiText("Clear guides")}</MenuAction>
          <MenuAction commands={commands} command="command-context-bar" params={{ mode: contextBar === "hidden" ? "auto" : "hidden" }}
            checked={{ role: "menuitemcheckbox", value: contextBar !== "hidden" }}>
            {uiText("Context bar")}
          </MenuAction>
          <span className="menu-divider" role="separator" />
          <span className="menu-group-label" aria-hidden="true">{uiText("Color vision proof")}</span>
          {PROOF_VIEWS.map(mode => (
            <MenuAction key={mode} commands={commands} command="command-proof-view" params={{ mode }}
              checked={{ role: "menuitemradio", value: proofView === mode }}>
              {uiText(PROOF_LABELS[mode])}
            </MenuAction>
          ))}
          <span className="menu-divider" role="separator" />
          <MenuAction commands={commands} command="command-search-assets">{uiText("Assets panel")}</MenuAction>
          <MenuAction commands={commands} command="command-open-layers">{uiText("Layers panel")}</MenuAction>
          <MenuAction commands={commands} command="command-open-styles">{uiText("Styles panel")}</MenuAction>
          <MenuAction commands={commands} command="command-publication-check">{uiText("Licensing panel")}</MenuAction>
        </div>
      </details>
      <details className="app-menu" name="application-menu">
        <summary>{uiText("Help")}</summary>
        <div role="menu">
          <MenuAction commands={commands} command="command-quick-actions">{uiText("Quick actions")}</MenuAction>
          <MenuAction commands={commands} command="command-shortcuts">{uiText("Keyboard shortcuts")}</MenuAction>
          <a
            role="menuitem"
            href={localePath(locale, 'help')}
            target="_blank"
            rel="noreferrer"
          >{uiText("Documentation")}</a>
          <MenuAction commands={commands} command="command-settings">{uiText('About {{product}}', {product: product.displayName})}</MenuAction>
        </div>
      </details>
      <label className="title-field">
        <span>{uiText("Title")}</span>
        <input
          aria-label={uiText("Figure title")}
          value={title}
          spellCheck={false}
          onChange={(event) => commands.run("command-set-title", {title: event.currentTarget.value})}
        />
      </label>
      <LanguagePicker />
      <button className="menu-settings" type="button" onClick={() => commands.run("command-settings")}>
        <Settings aria-hidden="true" />{uiText("Settings")}</button>
    </nav>
  );
}
