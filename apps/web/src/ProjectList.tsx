import { ListChecksIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CheckboxField } from "./CheckboxField.js";
import { ErrorAlert } from "./ErrorAlert.js";
import { Badge } from "./components/ui/Badge.js";
import { Pagination, PaginationContent, PaginationItem } from "./components/ui/Pagination.js";
import type { GitHubList, SearchItem, SearchResults } from "@gh-stars/core";
import { CleanupDialog } from "./CleanupDialog.js";
import { CleanupResults } from "./CleanupResults.js";
import { useCleanupReview } from "./use-cleanup-review.js";
import { Button } from "./components/ui/button.js";
import { cn } from "./lib/utils.js";

const PAGE_SIZE = 50;
const FIELD_NAMES = {
  name: "仓库名",
  description: "官方介绍",
  topics: "Topics",
  readme: "README",
  tags: "本地标签",
  note: "个人备注",
  summary: "AI 摘要",
};

interface Props {
  resource: { data: SearchResults | null; dataUrl?: string; loading: boolean; error: string };
  searchUrl: string;
  selected: string | null;
  lists: GitHubList[];
  offset: number;
  session: string;
  hasFilters: boolean;
  onChanged: () => void;
  onSelect: (id: string) => void;
  onPage: (offset: number) => void;
  onRetry: () => void;
  onClear: () => void;
}

export function ProjectList({ resource, searchUrl, selected, lists, offset, session, hasFilters, onChanged, onSelect, onPage, onRetry, onClear }: Props) {
  const { data, dataUrl, loading, error } = resource;
  const current = dataUrl === searchUrl;
  const results = current || error ? data : null;
  const [cleanupMode, setCleanupMode] = useState(false);
  const cleanup = useCleanupReview(current ? data?.items ?? [] : [], searchUrl, session, onChanged);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const pageRequested = useRef(false);
  const changePage = (next: number) => {
    pageRequested.current = true;
    onPage(next);
  };
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [searchUrl]);
  useEffect(() => {
    if (loading || !pageRequested.current) return;
    pageRequested.current = false;
    scroll.current?.scrollTo(0, 0);
    const focused = document.activeElement;
    if (focused === document.body || scroll.current?.contains(focused)) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [loading, searchUrl]);

  const toggleCleanup = () => {
    if (cleanupMode) cleanup.clearSelection();
    setCleanupMode(!cleanupMode);
  };
  const canClean = cleanupMode && current && !error;

  return (
    <section className="project-results" aria-labelledby="results-heading">
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-2">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <h2 ref={heading} tabIndex={-1} id="results-heading" className="text-base font-semibold">项目库</h2>
          <p className="text-xs tabular-nums text-muted-foreground" role="status">
            {results && !error && !loading ? `${results.total} 个结果` : ""}
          </p>
        </div>
        <Button type="button" variant={cleanupMode ? "secondary" : "ghost"} size="sm" aria-pressed={cleanupMode}
          disabled={!cleanupMode && (!results?.items.length || Boolean(error) || loading)} onClick={toggleCleanup}>
          <ListChecksIcon aria-hidden="true" />批量清理
        </Button>
      </div>
      {canClean && Boolean(results?.items.length) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-5 py-2">
          <span className="text-xs text-muted-foreground" role="status">已选 {cleanup.selectedItems.length} 项 · 当前页</span>
          <Button type="button" variant="destructive" size="sm" disabled={loading || cleanup.selectedItems.length === 0} onClick={cleanup.preview}>
            预览取消 Star
          </Button>
        </div>
      )}
      <div ref={scroll} className="project-results-scroll" tabIndex={0} role="region" aria-label="项目列表">
        <SearchFeedback loading={loading} error={error} hasResults={Boolean(results)} onRetry={onRetry} />
        {results && results.incomplete > 0 && (
          <p className="border-b border-border bg-muted/50 px-5 py-2 text-xs leading-relaxed text-muted-foreground">
            {results.incomplete} 个项目的资料或访问状态不完整，结果基于已保存字段。
          </p>
        )}
        {cleanup.receipts.length > 0 && <div className="px-5 pt-3"><CleanupResults receipts={cleanup.receipts} /></div>}
        <div aria-busy={loading}>
          {results?.total === 0 && !error && !loading && (
            <div className="px-5 py-10">
              <h3 className="text-base font-semibold">{hasFilters ? "没有找到匹配项目" : "项目库暂无收藏"}</h3>
              {hasFilters && <>
                <p className="mt-2 text-sm text-muted-foreground">试试更短的关键词，或调整筛选条件。</p>
                <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onClear}>清除搜索和筛选</Button>
              </>}
            </div>
          )}
          <ProjectRows items={results?.items ?? []} selected={selected} lists={lists} onSelect={onSelect}
            cleanup={canClean ? { items: cleanup.selectedItems, disabled: loading, select: cleanup.select } : null} />
          {current && !error && results && results.total > PAGE_SIZE && (
            <ResultPagination offset={offset} total={results.total} loading={loading} onPage={changePage} />
          )}
        </div>
      </div>
      <CleanupDialog open={cleanup.dialogOpen}
        onOpenChange={(open) => { if (!cleanup.applying) cleanup.setDialogOpen(open); }}
        repositories={cleanup.selectedItems} error={cleanup.error} applying={cleanup.applying} onConfirm={cleanup.confirm} />
    </section>
  );
}

interface RowProps {
  items: SearchItem[];
  selected: string | null;
  lists: GitHubList[];
  onSelect: (id: string) => void;
  cleanup: { items: SearchItem[]; disabled: boolean; select: (id: string, checked: boolean) => void } | null;
}

function ProjectRows({ items, selected, lists, onSelect, cleanup }: RowProps) {
  return (
    <ul role="list" className="m-0 list-none p-0">
      {items.map((item) => (
        <li key={item.id} className={cn("flex border-b border-border border-l-2 border-l-transparent", selected === item.id && "border-l-primary bg-accent/50")}>
          {cleanup && <CheckboxField ariaLabel={`清理选择 ${item.nameWithOwner}`}
            checked={cleanup.items.some((candidate) => candidate.id === item.id)}
            disabled={cleanup.disabled} onCheckedChange={(checked) => cleanup.select(item.id, checked)} className="min-h-7 shrink-0 self-start ps-5 py-2.5">
            <span className="sr-only">清理选择 {item.nameWithOwner}</span>
          </CheckboxField>}
          <Button type="button" variant="ghost" aria-labelledby={`project-title-${item.id}`} aria-describedby={`project-info-${item.id}`} aria-pressed={selected === item.id}
            className="block h-auto min-w-0 flex-1 cursor-pointer rounded-none border-0 px-5 py-2.5 text-left font-normal whitespace-normal transition-colors hover:bg-muted/70 aria-pressed:hover:bg-accent/70 active:not-aria-[haspopup]:translate-y-0 active:bg-accent aria-pressed:hover:active:bg-accent focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring focus-visible:-outline-offset-2 focus-visible:ring-0"
            onClick={() => onSelect(item.id)}>
            <ProjectRowContent item={item} selected={selected === item.id} lists={lists} />
          </Button>
        </li>
      ))}
    </ul>
  );
}

function SearchFeedback({ loading, error, hasResults, onRetry }: { loading: boolean; error: string; hasResults: boolean; onRetry: () => void }) {
  if (error) return (
    <div className="border-b border-border px-5 py-3">
      <ErrorAlert>{error}</ErrorAlert>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>重试搜索</Button>
        {hasResults && <p className="text-xs text-muted-foreground">下方为上一次成功的搜索结果。</p>}
      </div>
    </div>
  );
  if (loading) return (
    <div className="flex items-center gap-2 px-5 py-3 text-sm text-muted-foreground">
      <progress aria-label="正在搜索本地资料" className="h-1.5 w-10 accent-primary" />
      正在搜索本地资料…
    </div>
  );
  return null;
}

function ResultPagination({ offset, total, loading, onPage }: { offset: number; total: number; loading: boolean; onPage: (offset: number) => void }) {
  return (
    <Pagination className="px-5 py-4" aria-label="搜索结果分页">
      <PaginationContent className="w-full flex-wrap justify-between gap-3">
        <PaginationItem>
          <Button type="button" variant="outline" disabled={loading || offset === 0} onClick={() => onPage(Math.max(0, offset - PAGE_SIZE))}>上一页</Button>
        </PaginationItem>
        <PaginationItem><span className="font-mono text-xs text-muted-foreground">{offset + 1}–{Math.min(offset + PAGE_SIZE, total)}</span></PaginationItem>
        <PaginationItem>
          <Button type="button" variant="outline" disabled={loading || offset + PAGE_SIZE >= total} onClick={() => onPage(offset + PAGE_SIZE)}>下一页</Button>
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}

function ProjectRowContent({ item, selected, lists }: { item: SearchItem; selected: boolean; lists: GitHubList[] }) {
  const categories = lists.filter((list) => item.listIds.includes(list.id)).map((list) => list.name);
  return (
    <span className="block min-w-0">
      <span id={`project-title-${item.id}`} className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cn("min-w-0 font-mono text-sm font-semibold [overflow-wrap:anywhere]", selected && "text-primary")}>{item.nameWithOwner}</span>
        {item.isPrivate && <Badge variant="secondary">私有</Badge>}
        {item.isArchived && <Badge variant="outline">已归档</Badge>}
      </span>
      <span id={`project-info-${item.id}`} className="block">
        <span className="mt-0.5 line-clamp-2 text-sm leading-snug [overflow-wrap:anywhere]">{item.summary || item.description || "暂无介绍"}</span>
        <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{[item.language || "未标注语言", categories.join(" / ") || "未分类", ...item.tags].join(" · ")}</span>
        {item.matches.slice(0, 2).map((match) => <span className="mt-1.5 block text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]" key={match.field}><Badge variant="secondary" className="mr-1">{FIELD_NAMES[match.field]}</Badge> {match.text}</span>)}
        {item.readmeStatus !== "available" && <span className="mt-1.5 block text-xs leading-relaxed text-muted-foreground">README {item.readmeStatus === "missing" ? "缺失" : item.readmeStatus === "pending" ? "尚未取得" : "读取失败"}</span>}
        {item.accessStatus === "unknown" && <span className="mt-1.5 block text-xs leading-relaxed text-muted-foreground">当前访问状态待确认，使用本地缓存</span>}
      </span>
    </span>
  );
}
