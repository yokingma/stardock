import { useEffect, useRef, useState, type ReactNode } from "react";
import type { GroupImperativeHandle, PanelImperativeHandle } from "react-resizable-panels";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "./components/ui/Resizable.js";
import { COLLECTION_MIN_WIDTH, DETAIL_MIN_WIDTH, DESKTOP_PANELS_QUERY, compactPanelLayout, defaultDetailWidth, detailWidthFromLayout, readDetailWidth, saveDetailWidth } from "./panel-layout.js";

function useDesktopPanels() {
  const [desktop, setDesktop] = useState(() => typeof window !== "undefined" && window.matchMedia(DESKTOP_PANELS_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(DESKTOP_PANELS_QUERY);
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return desktop;
}

function initialDetailWidth(): number {
  if (typeof window === "undefined") return defaultDetailWidth(1024);
  try { return readDetailWidth(window.localStorage) ?? defaultDetailWidth(window.innerWidth); }
  catch { return defaultDetailWidth(window.innerWidth); }
}

function usePanelLayout(managementOpen: boolean, detailOpen: boolean) {
  const desktop = useDesktopPanels();
  const detail = useRef<PanelImperativeHandle>(null);
  const group = useRef<HTMLDivElement>(null);
  const groupApi = useRef<GroupImperativeHandle>(null);
  const separator = useRef<HTMLDivElement>(null);
  const [initialWidth] = useState(initialDetailWidth);
  const preferredWidth = useRef(initialWidth);
  const remember = (width: number) => {
    preferredWidth.current = width;
    try { saveDetailWidth(window.localStorage, width); }
    catch { /* Browser policy may deny access to localStorage itself. */ }
  };
  useEffect(() => {
    if (managementOpen) return;
    if (!desktop) {
      groupApi.current?.setLayout(compactPanelLayout(detailOpen));
      return;
    }
    let frame = 0;
    const restore = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (group.current && group.current.clientWidth > 0) detail.current?.resize(`${preferredWidth.current}px`);
      });
    };
    const observer = new ResizeObserver(restore);
    if (group.current) observer.observe(group.current);
    restore();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [desktop, managementOpen, detailOpen]);
  const reset = () => {
    const width = defaultDetailWidth(window.innerWidth);
    remember(width);
    detail.current?.resize(`${width}px`);
  };
  return { desktop, detail, group, groupApi, separator, initialWidth, remember, reset };
}

export function WorkbenchPanels({ children, managementOpen, detailOpen }: { children: [ReactNode, ReactNode]; managementOpen: boolean; detailOpen: boolean }) {
  const { desktop, detail, group, groupApi, separator, initialWidth, remember, reset } = usePanelLayout(managementOpen, detailOpen);
  return <div className="workspace-panels">
    <ResizablePanelGroup id="collection-detail" orientation="horizontal" elementRef={group} groupRef={groupApi} disabled={!desktop || managementOpen}
      resizeTargetMinimumSize={{ fine: 8, coarse: 24 }}
      onLayoutChanged={(layout, meta) => {
        if (!desktop || managementOpen || !meta.isUserInteraction) return;
        const width = detailWidthFromLayout(layout, group.current?.clientWidth ?? 0, separator.current?.clientWidth ?? 0);
        if (width !== null && width >= DETAIL_MIN_WIDTH) remember(width);
      }}>
      <ResizablePanel id="collection-panel" className="collection-panel" minSize={desktop ? COLLECTION_MIN_WIDTH : 0}>
        {children[0]}
      </ResizablePanel>
      <ResizableHandle aria-label="调整项目库与详情宽度" title="拖动或用方向键调整宽度，双击恢复默认"
        elementRef={separator} disableDoubleClick onDoubleClick={reset} />
      <ResizablePanel id="detail-panel" className="detail-panel" panelRef={detail} minSize={desktop ? DETAIL_MIN_WIDTH : 0}
        defaultSize={`${initialWidth}px`} groupResizeBehavior="preserve-pixel-size">
        {children[1]}
      </ResizablePanel>
    </ResizablePanelGroup>
  </div>;
}
