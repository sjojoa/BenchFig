import { FolderClock, Palette, Shapes, Table2 } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { t, type Locale } from "../i18n/messages";
import { uiText } from "../i18n/runtime";

export type LeftTab = "assets" | "figures" | "data" | "styles";

const tabs: readonly LeftTab[] = ["assets", "figures", "data", "styles"];
const tabLabel = (locale: Locale, tab: LeftTab) => tab === "styles" ? uiText("Styles") : t(locale, tab);
export const leftTabId = (tab: LeftTab) => `left-tab-${tab}`;
const leftPanelId = (tab: LeftTab) => `left-panel-${tab}`;

// The sidebar's width: dragged on its right edge (or arrow keys there), remembered in this browser.
const WIDTH_KEY = "benchfig.leftPanelWidth", MIN_WIDTH = 240, MAX_WIDTH = 640;
const clampWidth = (px: number) => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, px)));
const applyWidth = (px: number) => document.documentElement.style.setProperty("--panel-left-width", px + "px");

function useSidebarWidth() {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    let saved = NaN;
    try { saved = Number(window.localStorage.getItem(WIDTH_KEY)); } catch { /* storage blocked: keep the default */ }
    if (saved >= MIN_WIDTH && saved <= MAX_WIDTH) { applyWidth(saved); setWidth(saved); }
  }, []);
  const set = (px: number, persist: boolean) => {
    const next = clampWidth(px);
    applyWidth(next); setWidth(next);
    if (persist) try { window.localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* a per-browser convenience only */ }
  };
  const reset = () => {
    document.documentElement.style.removeProperty("--panel-left-width"); setWidth(null);
    try { window.localStorage.removeItem(WIDTH_KEY); } catch { /* a per-browser convenience only */ }
  };
  return { width, set, reset };
}

interface LeftSidebarProps {
  locale: Locale;
  tab: LeftTab;
  /** Saved-figure count for the Figures tab; null while unknown. */
  figureCount: number | null;
  onTabChange: (tab: LeftTab) => void;
  assets: ReactNode;
  figures: ReactNode;
  data: ReactNode;
  styles: ReactNode;
}

/** The editor's left column: Assets and Figures as WAI-ARIA tabs. Both panels stay mounted. */
export function LeftSidebar({
  locale,
  tab,
  figureCount,
  onTabChange,
  assets,
  figures,
  data,
  styles,
}: LeftSidebarProps) {
  const asideRef = useRef<HTMLElement>(null), drag = useRef<{ x: number; width: number } | null>(null);
  const sidebar = useSidebarWidth();
  const currentWidth = () => sidebar.width ?? asideRef.current?.getBoundingClientRect().width ?? 288;
  const onResizeDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width: currentWidth() };
  };
  const onResizeMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current) sidebar.set(drag.current.width + event.clientX - drag.current.x, false);
  };
  const onResizeUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    sidebar.set(drag.current.width + event.clientX - drag.current.x, true);
    drag.current = null;
  };
  const onResizeKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault(); event.stopPropagation();
    sidebar.set(currentWidth() + (event.key === "ArrowRight" ? 24 : -24), true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    // The editor's window-level arrow keys nudge the canvas selection.
    event.preventDefault();
    event.stopPropagation();
    const step = event.key === "ArrowRight" ? 1 : tabs.length - 1;
    const next = tabs[(tabs.indexOf(tab) + step) % tabs.length] ?? "assets";
    onTabChange(next);
    document.getElementById(leftTabId(next))?.focus();
  };

  return (
    <aside ref={asideRef} className="left-sidebar" aria-label={t(locale, "library")}>
      <div className="left-sidebar-resize" role="separator" aria-orientation="vertical" tabIndex={0}
        aria-label={uiText("Resize panel")} title={uiText("Drag to resize. Double-click to reset.")}
        aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={Math.round(sidebar.width ?? 288)}
        onPointerDown={onResizeDown} onPointerMove={onResizeMove} onPointerUp={onResizeUp} onPointerCancel={onResizeUp}
        onKeyDown={onResizeKey} onDoubleClick={sidebar.reset} />
      <div
        className="inspector-tabs left-tabs"
        role="tablist"
        aria-label={t(locale, "libraryPanels")}
      >
        {tabs.map((value) => (
          <button
            key={value}
            id={leftTabId(value)}
            type="button"
            role="tab"
            aria-selected={tab === value}
            aria-controls={leftPanelId(value)}
            tabIndex={tab === value ? 0 : -1}
            onClick={() => onTabChange(value)}
            onKeyDown={onKeyDown}
          >
            {value === "assets" ? <Shapes /> : value === 'data' ? <Table2 /> : value === "styles" ? <Palette /> : <FolderClock />}
            <span className="tab-label" title={tabLabel(locale, value)}>{tabLabel(locale, value)}</span>
            {value === "figures" && figureCount !== null && (
              <span>{figureCount}</span>
            )}
          </button>
        ))}
      </div>
      {tabs.map((value) => (
        <div
          key={value}
          id={leftPanelId(value)}
          className="left-tabpanel"
          role="tabpanel"
          aria-labelledby={leftTabId(value)}
          tabIndex={0}
          hidden={tab !== value}
        >
          {value === "assets" ? assets : value === 'data' ? data : value === "styles" ? styles : figures}
        </div>
      ))}
    </aside>
  );
}
