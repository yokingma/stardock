import { SearchIcon, SlidersHorizontalIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { Label } from "./components/ui/Label.js";
import { DateFilter } from "./DateFilter.js";
import { Disclosure } from "./Disclosure.js";
import type { Bootstrap } from "./api.js";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { FilterSelect } from "./FilterSelect.js";
import { EMPTY_FILTERS, getActiveFilters, getCategoryScope, UNCLASSIFIED_SCOPE, withCategoryScope, type Filters } from "./search-filters.js";

interface Props {
  data: Bootstrap | null;
  filters: Filters;
  draft: Filters;
  onDraftChange: (draft: Filters) => void;
  onSearch: (filters: Filters) => void;
}

export function SearchForm({ data, filters, draft, onDraftChange, onSearch }: Props) {
  const active = getActiveFilters(filters, data?.lists ?? []);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const query = draft.q.trim();
    if (query === filters.q) return;
    const timer = window.setTimeout(() => {
      onSearch({ ...filters, q: query });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draft.q, filters.q, filters.list, filters.tag, filters.language, filters.unclassified, filters.archived, filters.inactiveBefore, onSearch]);
  const applyFromChip = (next: Filters) => {
    onSearch(next);
    input.current?.focus();
  };
  return (
    <search aria-label="搜索收藏" className="@container">
      <form action="/" method="get" aria-labelledby="search-label" onSubmit={(event) => {
        event.preventDefault();
        onSearch({ ...draft, q: draft.q.trim() });
      }}>
        <Label id="search-label" htmlFor="query" className="sr-only">搜索收藏项目</Label>
        <span id="search-help" className="sr-only">使用空格或逗号分隔关键词，命中任意一个词即可找到项目。</span>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <SearchIcon aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input ref={input} id="query" name="q" type="search" value={draft.q} onChange={(event) => onDraftChange({ ...draft, q: event.target.value })}
              placeholder="搜索仓库名、README、标签或备注" autoCapitalize="none" autoCorrect="off"
              spellCheck={false} enterKeyHint="search" aria-describedby="search-help" className="h-10 bg-card pl-9" />
          </div>
          <Button type="submit">搜索</Button>
        </div>
        <p className="mt-1 px-1 text-xs text-muted-foreground">空格或逗号分隔，命中任一关键词即可</p>
        <Disclosure className="mt-1" title={<span className="flex items-center gap-2"><SlidersHorizontalIcon aria-hidden="true" />筛选条件</span>}>
          <FilterFields data={data} draft={draft} onChange={onDraftChange} />
        </Disclosure>
        {active.length > 0 && <div aria-label="已应用筛选" role="group" className="mt-2 flex flex-wrap items-center gap-1.5">
          {active.map(({ key, label, without }) => (
            <Button key={key} type="button" size="sm" variant="secondary" className="h-auto min-h-7 max-w-full whitespace-normal text-left [overflow-wrap:anywhere]"
              aria-label={`移除 ${label}`} onClick={() => applyFromChip(without)}>
              {label}<XIcon aria-hidden="true" />
            </Button>
          ))}
          <Button type="button" size="sm" variant="ghost" onClick={() => applyFromChip({ ...EMPTY_FILTERS, q: filters.q })}>清空筛选</Button>
        </div>}
      </form>
    </search>
  );
}

function FilterFields({ data, draft, onChange }: { data: Bootstrap | null; draft: Filters; onChange: (draft: Filters) => void }) {
  return (
    <fieldset className="mt-1 min-w-0 rounded-lg border border-border bg-card p-3">
      <legend className="sr-only">筛选条件</legend>
      <div className="grid grid-cols-1 items-end gap-3 @[24rem]:grid-cols-2 @[37rem]:grid-cols-3">
        <FilterSelect name="scope" label="GitHub 分类" allLabel="全部分类" value={getCategoryScope(draft)} onChange={(scope) => onChange(withCategoryScope(draft, scope))}
          options={[{ value: UNCLASSIFIED_SCOPE, label: "未分类" }, ...(data?.lists ?? []).map((list) => ({
            value: getCategoryScope({ ...EMPTY_FILTERS, list: list.id }), label: list.name,
          }))]} />
        <FilterSelect name="language" label="语言" allLabel="全部语言" value={draft.language} onChange={(language) => onChange({ ...draft, language })}
          options={(data?.languages ?? []).map((language) => ({ value: language, label: language }))} />
        <FilterSelect name="tag" label="本地标签" allLabel="全部标签" value={draft.tag} onChange={(tag) => onChange({ ...draft, tag })}
          options={(data?.tags ?? []).map((tag) => ({ value: tag, label: tag }))} />
        <FilterSelect name="archived" label="归档状态" allLabel="全部状态" value={draft.archived} onChange={(archived) => onChange({ ...draft, archived })}
          options={[{ value: "true", label: "仅归档项目" }]} />
        <DateFilter value={draft.inactiveBefore} onChange={(inactiveBefore) => onChange({ ...draft, inactiveBefore })} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="submit" variant="outline">应用筛选</Button>
        <Button type="button" variant="ghost" onClick={() => onChange({ ...EMPTY_FILTERS, q: draft.q })}>重置条件</Button>
      </div>
    </fieldset>
  );
}
