import { ErrorAlert } from "./ErrorAlert.js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SearchResults } from "@gh-stars/core";
import { ProjectDetail } from "./ProjectDetail.js";
import { ProjectList } from "./ProjectList.js";
import { SearchForm } from "./SearchForm.js";
import { EMPTY_FILTERS, type Filters } from "./search-filters.js";
import { useResource, useWorkbench } from "./use-workbench.js";
import { SyncHeader } from "./SyncHeader.js";
import { ManagementPanel } from "./ManagementPanel.js";
import { WorkbenchNavigation } from "./WorkbenchNavigation.js";
import { Button } from "./components/ui/button.js";
import { WorkbenchPanels } from "./WorkbenchPanels.js";
export function App() {
  const workbench = useWorkbench();
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  const [offset, setOffset] = useState(0);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [managementOpen, setManagementOpen] = useState(false);
  const managementPane = useRef<HTMLElement>(null);
  const manageButton = useRef<HTMLButtonElement>(null);
  const restoreManagementFocus = useRef(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const detailPane = useRef<HTMLElement>(null);
  const collectionPane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (managementOpen) {
      restoreManagementFocus.current = true;
      managementPane.current?.focus();
      return;
    }
    if (!restoreManagementFocus.current) return;
    restoreManagementFocus.current = false;
    if (manageButton.current?.getClientRects().length) manageButton.current.focus();
    else if (detailPane.current?.getClientRects().length) detailPane.current.focus();
    else collectionPane.current?.focus();
  }, [managementOpen]);
  useEffect(() => {
    if (detailOpen) detailPane.current?.focus();
    else if (selected) collectionPane.current?.querySelector<HTMLButtonElement>('.project-results-scroll [aria-pressed="true"]')?.focus();
  }, [selected, detailOpen]);
  useEffect(() => { detailPane.current?.scrollTo(0, 0); }, [selected]);
  const [saved, setSaved] = useState(0);
  const revision = `${workbench.revision}:${saved}`;
  const parameters = new URLSearchParams({
    ...filters,
    offset: String(offset),
  });
  const searchUrl = `/api/search?${parameters}`;
  const result = useResource<SearchResults>(searchUrl, `${revision}:${searchAttempt}`);
  const search = useCallback((next: Filters) => {
    restoreManagementFocus.current = false;
    setManagementOpen(false);
    setFilters(next);
    setDraft(next);
    setOffset(0);
    setSelected(null);
    setDetailOpen(false);
    setSearchAttempt((attempt) => attempt + 1);
  }, []);
  const onSaved = () => {
    setSaved((value) => value + 1);
    void workbench.refresh();
  };
  return (
    <div className="workbench-shell">
      <a href={managementOpen ? "#category-management" : detailOpen ? "#project-details" : "#collection"} className="fixed left-2 top-2 z-50 -translate-y-[200%] bg-foreground px-4 py-2 text-primary-foreground focus:translate-y-0 focus-visible:outline-2 focus-visible:outline-ring">
        {managementOpen ? "跳到分类管理" : detailOpen ? "跳到项目详情" : "跳到项目库"}
      </a>
      <SyncHeader
        data={workbench.data}
        error={workbench.error}
        onSync={() => {
          if (workbench.data)
            void workbench.synchronize(workbench.data.session);
        }}
        onRefreshMaterials={() => {
          if (workbench.data) void workbench.refreshMaterials(workbench.data.session);
        }}
      />
      {(workbench.error ||
        workbench.data?.sync?.error ||
        workbench.data?.syncError ||
        workbench.data?.exportError) && (
        <ErrorAlert className="rounded-none border-0 border-b border-destructive/20 bg-destructive/10 px-5 py-3 sm:px-8">
          {workbench.error ||
            workbench.data?.sync?.error ||
            workbench.data?.syncError ||
            workbench.data?.exportError}
        </ErrorAlert>
      )}
      <main className="workspace" data-detail-open={detailOpen} data-management-open={managementOpen}>
        <WorkbenchNavigation data={workbench.data} filters={filters} onSearch={search} managementOpen={managementOpen} onManage={() => setManagementOpen(true)} manageButtonRef={manageButton} />
        <WorkbenchPanels managementOpen={managementOpen} detailOpen={detailOpen}>
          <div ref={collectionPane} className="collection-pane" id="collection" tabIndex={-1}>
            <div className="collection-search">
              <SearchForm
                data={workbench.data}
                filters={filters}
                draft={draft}
                onDraftChange={setDraft}
                onSearch={search}
              />
            </div>
            <ProjectList
              resource={result}
              searchUrl={searchUrl}
              lists={workbench.data?.lists ?? []}
              session={workbench.data?.session ?? ""}
              onChanged={onSaved}
              selected={selected}
              onSelect={(id) => { setSelected(id); setDetailOpen(true); }}
              offset={offset}
              onPage={setOffset}
              onRetry={() => setSearchAttempt((attempt) => attempt + 1)}
              onClear={() => { search(EMPTY_FILTERS); document.getElementById("query")?.focus(); }}
              hasFilters={Object.values(filters).some(Boolean)}
            />
          </div>
          <section id="project-details" ref={detailPane} className="detail-pane" tabIndex={-1} aria-label="项目详情">
            {selected && <div className="border-b border-border px-5 py-2 lg:hidden">
              <Button type="button" variant="ghost" onClick={() => setDetailOpen(false)}>← 返回项目库</Button>
            </div>}
            {selected && workbench.data ? (
              <ProjectDetail
                id={selected}
                session={workbench.data.session}
                lists={workbench.data.lists}
                revision={revision}
                onSaved={onSaved}
              />
            ) : (
              <aside className="px-6 py-6 text-muted-foreground">
                <h2 className="text-sm font-semibold text-card-foreground">项目详情</h2>
                <p className="mt-2 text-sm">选择项目以查看资料。</p>
              </aside>
            )}
          </section>
        </WorkbenchPanels>
        <section ref={managementPane} id="category-management" className="management-pane" tabIndex={-1} aria-label="分类管理">
          {workbench.data && <ManagementPanel lists={workbench.data.lists} session={workbench.data.session} onChanged={onSaved} onClose={() => setManagementOpen(false)} returnLabel={detailOpen && selected ? "返回项目详情" : "返回项目库"} />}
        </section>
      </main>
    </div>
  );
}
