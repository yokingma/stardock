import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/Collapsible.js";
import { useRef, useState, type RefObject } from "react";
import type { Bootstrap } from "./api.js";
import { EMPTY_FILTERS, type Filters } from "./search-filters.js";
import { Button } from "./components/ui/button.js";
import { NAVIGATION_ITEM_CLASS } from "./lib/navigation-styles.js";

interface Props {
  data: Bootstrap | null;
  filters: Filters;
  onSearch: (filters: Filters) => void;
  managementOpen: boolean;
  onManage: () => void;
  manageButtonRef: RefObject<HTMLButtonElement | null>;
}

export function WorkbenchNavigation({ data, filters, onSearch, managementOpen, onManage, manageButtonRef }: Props) {
  const [expanded, setExpanded] = useState(false);
  const toggleButton = useRef<HTMLButtonElement>(null);
  const selectFilters = (next: Filters) => {
    if (expanded) toggleButton.current?.focus();
    onSearch(next);
    setExpanded(false);
  };
  return <Collapsible asChild open={expanded} onOpenChange={setExpanded}><nav className="workspace-nav bg-sidebar text-left text-sidebar-foreground" aria-label="项目范围">
    <div className="flex items-center justify-between gap-3 px-4 py-2 lg:hidden">
      <span className="min-w-0 break-words text-sm font-medium">{filters.unclassified ? "未分类" : data?.lists.find(list => list.id === filters.list)?.name || "全部收藏"}</span>
      <CollapsibleTrigger asChild><Button ref={toggleButton} type="button" variant="ghost">分类与管理 {expanded ? "−" : "+"}</Button></CollapsibleTrigger>
    </div>
    <CollapsibleContent forceMount className={`workspace-nav-content ${expanded ? "" : "hidden lg:block"}`}>
      <p className="mb-2 px-3 text-xs font-semibold text-muted-foreground">收藏资料</p>
      <Button type="button" variant="ghost" className={NAVIGATION_ITEM_CLASS} aria-pressed={!managementOpen && !filters.unclassified && !filters.list} onClick={() => selectFilters(EMPTY_FILTERS)}>
        全部收藏 <span className="ml-auto font-mono text-xs text-muted-foreground">{data?.count ?? "—"}</span>
      </Button>
      <Button type="button" variant="ghost" className={NAVIGATION_ITEM_CLASS} aria-pressed={!managementOpen && Boolean(filters.unclassified)} onClick={() => selectFilters({ ...EMPTY_FILTERS, unclassified: "true" })}>未分类</Button>
      <div className="mb-1 mt-5 flex items-center justify-between gap-2 ps-3 pe-1">
        <h2 className="whitespace-nowrap text-xs font-semibold text-muted-foreground">GitHub 分类 <span className="ml-1 font-mono">{data?.lists.length ?? 0}</span></h2>
        <Button ref={manageButtonRef} type="button" variant="ghost" size="sm" className="border-0 px-2 text-xs font-normal text-muted-foreground hover:text-sidebar-foreground" disabled={!data} aria-pressed={managementOpen} onClick={() => { setExpanded(false); onManage(); }}>管理</Button>
      </div>
      <ul className="m-0 list-none space-y-1 p-0">
        {data?.lists.map(list => <li key={list.id}><Button type="button" variant="ghost" className={NAVIGATION_ITEM_CLASS} aria-pressed={!managementOpen && filters.list === list.id} onClick={() => selectFilters({ ...EMPTY_FILTERS, list: list.id })}>
          <span className="min-w-0 break-words">{list.name}{list.isPrivate ? " · 私有" : ""}</span>
        </Button></li>)}
      </ul>
    </CollapsibleContent>
  </nav></Collapsible>;
}
