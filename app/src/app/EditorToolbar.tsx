import { uiText } from "../i18n/runtime";
import {
  ArrowDown,
  ChartNoAxesCombined,
  ArrowDownToLine,
  ArrowRight,
  ArrowUp,
  ArrowUpToLine,
  BoxSelect,
  Circle,
  Copy,
  Download,
  FilePlus2,
  FolderOpen,
  Group,
  Hand,
  ImageDown,
  Minus,
  MousePointer2,
  MoreHorizontal,
  Redo2,
  Save,
  Square,
  TextCursorInput,
  Trash2,
  Undo2,
  Ungroup,
} from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import type { CommandSurface } from "../editor/commands";
import { ShapeGallery } from "./ShapeGallery";

interface EditorToolbarProps {
  commands: CommandSurface;
  panning: boolean;
  exportScale: number;
  insertPlotLabel: string;
}

// The icon-button markup, with the registry's enablement and disabled reason.
function CommandIconButton({
  commands,
  command,
  params,
  label,
  testId,
  children,
}: {
  commands: CommandSurface;
  command: string;
  params?: Record<string, unknown>;
  label: string;
  testId?: string;
  children: ReactNode;
}) {
  const reason = commands.reason(command);
  return (
    <button
      type="button"
      className="icon-button"
      onClick={() => commands.run(command, params)}
      disabled={reason !== null}
      aria-label={label}
      aria-description={reason ?? undefined}
      title={reason ? `${label} — ${reason}` : label}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

function ToolbarCell({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`toolbar-cell ${className}`} role="group" aria-label={label}>
      <span className="cell-label" aria-hidden="true">
        {label}
      </span>
      <div className="toolbar-group">{children}</div>
    </div>
  );
}

function ToolButton({
  label,
  caption,
  icon,
  active,
  onClick,
  testId,
}: {
  label: string;
  caption: string;
  icon: ReactNode;
  active?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      className={`toolbar-tool${active ? " is-active" : ""}`}
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      data-testid={testId}
    >
      {icon}
      <span>{caption}</span>
    </button>
  );
}

export function EditorToolbar({
  commands,
  panning,
  exportScale,
  insertPlotLabel,
}: EditorToolbarProps) {
  const runMoreAction = (
    event: MouseEvent<HTMLButtonElement>,
    command: string,
  ) => {
    commands.run(command);
    event.currentTarget.closest("details")?.removeAttribute("open");
  };

  return (
    <header className="topbar">
      <ToolbarCell label={uiText("File")} className="document-actions">
        <CommandIconButton commands={commands} command="command-new-figure" label={uiText("New document")}>
          <FilePlus2 />
        </CommandIconButton>
        <CommandIconButton commands={commands} command="command-open-project" label={uiText("Open project")}>
          <FolderOpen />
        </CommandIconButton>
        <CommandIconButton
          commands={commands}
          command="command-save-project"
          label={uiText("Save project file")}
          testId="save-project"
        >
          <Save />
        </CommandIconButton>
      </ToolbarCell>
      <ToolbarCell label={uiText("Edit")}>
        <CommandIconButton commands={commands} command="command-undo" label={uiText("Undo")} testId="undo">
          <Undo2 />
        </CommandIconButton>
        <CommandIconButton commands={commands} command="command-redo" label={uiText("Redo")} testId="redo">
          <Redo2 />
        </CommandIconButton>
        <CommandIconButton commands={commands} command="command-duplicate" label={uiText("Duplicate selection")}>
          <Copy />
        </CommandIconButton>
        <CommandIconButton commands={commands} command="command-delete" label={uiText("Delete selection")}>
          <Trash2 />
        </CommandIconButton>
      </ToolbarCell>
      <ToolbarCell label={uiText("Tool")} className="mode-tools">
        <ToolButton
          label={uiText("Select tool")}
          caption={uiText("Select")}
          active={!panning}
          onClick={() => commands.run("command-pan", {active: false})}
          icon={<MousePointer2 />}
        />
        <ToolButton
          label={uiText("Pan tool")}
          caption={uiText("Pan")}
          active={panning}
          onClick={() => commands.run("command-pan", {active: !panning})}
          icon={<Hand />}
        />
      </ToolbarCell>
      <ToolbarCell label={uiText("Insert")} className="object-tools">
        <ToolButton label={insertPlotLabel} caption={insertPlotLabel} onClick={() => commands.run("command-create-chart")} testId="insert-plot" icon={<ChartNoAxesCombined />} />
        <ToolButton
          label={uiText("Add text")}
          caption={uiText("Text")}
          onClick={() => commands.run("command-add-text")}
          testId="add-text"
          icon={<TextCursorInput />}
        />
        <ToolButton
          label={uiText("Add rectangle")}
          caption={uiText("Rectangle")}
          onClick={() => commands.run("command-add-rectangle")}
          testId="add-rectangle"
          icon={<Square />}
        />
        <ToolButton
          label={uiText("Add ellipse")}
          caption={uiText("Ellipse")}
          onClick={() => commands.run("command-add-ellipse")}
          icon={<Circle />}
        />
        <ToolButton
          label={uiText("Add arrow")}
          caption={uiText("Arrow")}
          onClick={() => commands.run("command-add-arrow")}
          icon={<ArrowRight />}
        />
        <ShapeGallery onInsert={(shapeId) => commands.run("command-add-shape", {shapeId})} />
        <ToolButton label={uiText("Insert image")} caption={uiText("Image")} icon={<ImageDown />}
          onClick={() => commands.run("command-insert-image")} />
        <details className="toolbar-more">
          <summary
            role="button"
            aria-label={uiText("More drawing tools")}
            title={uiText("More drawing tools")}
          >
            <MoreHorizontal />
          </summary>
          <div className="toolbar-popover" role="menu">
            <button
              type="button"
              role="menuitem"
              onClick={(event) => runMoreAction(event, "command-add-line")}
            >
              <Minus />{uiText("Add line")}</button>
            <button
              type="button"
              role="menuitem"
              onClick={(event) => runMoreAction(event, "command-add-connector")}
            >
              <BoxSelect />{uiText("Add connector")}</button>
          </div>
        </details>
      </ToolbarCell>
      <ToolbarCell label={uiText("Arrange")} className="arrange-tools">
        <CommandIconButton commands={commands} command="command-group" label={uiText("Group selection")}>
          <Group />
        </CommandIconButton>
        <CommandIconButton commands={commands} command="command-ungroup" label={uiText("Ungroup selection")}>
          <Ungroup />
        </CommandIconButton>
        <CommandIconButton commands={commands} command="command-arrange" params={{action: "front"}} label={uiText("Bring to front")}>
          <ArrowUpToLine />
        </CommandIconButton>
        <CommandIconButton commands={commands} command="command-arrange" params={{action: "forward"}} label={uiText("Bring forward")}>
          <ArrowUp />
        </CommandIconButton>
        <CommandIconButton commands={commands} command="command-arrange" params={{action: "backward"}} label={uiText("Send backward")}>
          <ArrowDown />
        </CommandIconButton>
        <CommandIconButton commands={commands} command="command-arrange" params={{action: "back"}} label={uiText("Send to back")}>
          <ArrowDownToLine />
        </CommandIconButton>
      </ToolbarCell>
      <span className="toolbar-spacer" />
      <ToolbarCell label={uiText("Export")} className="export-actions">
        <button
          type="button"
          className="button primary export-button"
          onClick={() => commands.run("command-export-svg")}
          data-testid="export-svg"
        >
          <Download /> SVG
        </button>
        <button
          type="button"
          className="button export-button"
          onClick={() => commands.run("command-export-pdf")}
          data-testid="export-pdf"
        >
          PDF
        </button>
        <span className="export-png">
          <button
            type="button"
            className="button export-button"
            onClick={() => commands.run("command-export-png")}
            data-testid="export-png"
          >
            <ImageDown /> PNG {exportScale}×
          </button>
          <label className="export-scale">
            <span className="visually-hidden">{uiText("PNG export scale")}</span>
            <select
              aria-label={uiText("PNG export scale")}
              value={exportScale}
              onChange={(event) =>
                commands.run("command-set-png-scale", {scale: Number(event.currentTarget.value)})
              }
            >
              {[1, 2, 3, 4].map((scale) => (
                <option value={scale} key={scale}>
                  {scale}×
                </option>
              ))}
            </select>
          </label>
        </span>
      </ToolbarCell>
    </header>
  );
}
