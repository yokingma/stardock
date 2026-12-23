import { ErrorAlert } from "./ErrorAlert.js";
import { ConfirmationDialog } from "./ConfirmationDialog.js";
import { CheckboxField } from "./CheckboxField.js";
import { Disclosure } from "./Disclosure.js";
import { lazy, Suspense, useState } from "react";
import { PersonalEditor } from "./PersonalEditor.js";
import type { GitHubList, Repository } from "@gh-stars/core";
import { getErrorMessage, writeRequest } from "./api.js";
import { useResource } from "./use-workbench.js";
import { PendingSuggestions, sourceLabels } from "./PendingSuggestions.js";
import { Button } from "./components/ui/button.js";
import { cn } from "./lib/utils.js";
import { refreshProjectMaterials } from './material-refresh.js';
interface Props {
  id: string;
  session: string;
  revision: string;
  lists: GitHubList[];
  onSaved: () => void;
}
const DETAIL_PANEL_CLASS = "min-w-0 px-5 py-5 text-card-foreground xl:px-6";
const ReadmeMarkdown = lazy(() => import("./ReadmeMarkdown.js"));
const DETAIL_SECTIONS = [
  { id: "overview", label: "概览" },
  { id: "readme", label: "README" },
  { id: "personal", label: "个人资料" },
  { id: "suggestions", label: "待审建议" },
] as const;

export function ProjectDetail({
  id,
  session,
  revision,
  lists,
  onSaved,
}: Props) {
  const { data, error, loading } = useResource<Repository>(
    `/api/repositories/${encodeURIComponent(id)}`,
    revision,
  );
  if (error)
    return (
      <aside className={DETAIL_PANEL_CLASS}>
        <ErrorAlert>{error}</ErrorAlert>
      </aside>
    );
  if (!data || data.id !== id)
    return (
      <aside className={DETAIL_PANEL_CLASS}>
        <p>正在读取项目资料…</p>
      </aside>
    );
  return <DetailSections key={data.id} repository={data} lists={lists} session={session} revision={revision} onSaved={onSaved} loading={loading} />;
}

function DetailSections({ repository, lists, session, revision, onSaved, loading }: Omit<Props, "id"> & { repository: Repository; loading: boolean }) {
  const [activeSection, setActiveSection] = useState<(typeof DETAIL_SECTIONS)[number]["id"]>("overview");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState('');
  const refreshMaterials = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshMessage('');
    try {
      await refreshProjectMaterials(session, repository.id);
      setRefreshMessage('已开始刷新此项目 README，可继续浏览已有资料。');
      onSaved();
    } catch (cause) {
      setRefreshMessage(getErrorMessage(cause));
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <article className={DETAIL_PANEL_CLASS} aria-labelledby="detail-heading" aria-busy={loading}>
      <div className="space-y-1.5">
        <h2 id="detail-heading" className="font-mono text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{repository.nameWithOwner}</h2>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{repository.isPrivate ? "私有项目" : "公开项目"} · {repository.isStarred ? "已 Star" : "已取消 Star"}
            {repository.accessStatus === "unknown" && " · 访问状态待确认"}</span>
          <a className="inline-flex min-h-8 items-center font-medium underline-offset-4 hover:underline pointer-coarse:min-h-[44px]" href={repository.url} target="_blank" rel="noreferrer">打开 GitHub ↗</a>
        </div>
      </div>
      <nav aria-label="项目资料导航" className="mt-3 mb-4 flex flex-wrap items-center gap-1 border-b border-border pb-2">
        {DETAIL_SECTIONS.map(({ id, label }) => (
          <Button key={id} type="button" size="sm" variant="ghost" aria-controls={`detail-${id}`} aria-pressed={activeSection === id}
            className={cn("h-8", activeSection === id && "bg-accent text-accent-foreground")} onClick={() => setActiveSection(id)}>
            {label}
          </Button>
        ))}
      </nav>
      <div id="detail-overview" hidden={activeSection !== "overview"}>
        <ProjectOverview repository={repository} lists={lists} />
        <Disclosure className="mt-4 border-t border-border pt-1 [&_section]:mt-3 [&_section]:border-t-0 [&_section]:pt-0" title="编辑 GitHub 分类归属">
          <MembershipEditor key={JSON.stringify(repository.listIds)} repository={repository} lists={lists} session={session} onApplied={onSaved} />
        </Disclosure>
      </div>
      <div id="detail-readme" hidden={activeSection !== "readme"}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={refreshing || !repository.isStarred || repository.accessStatus !== 'accessible'} onClick={() => void refreshMaterials()}>
            {refreshing ? '正在请求刷新…' : '刷新此项目资料'}
          </Button>
          <p className="text-xs text-muted-foreground">仅重新获取此项目 README，不生成 AI 摘要。</p>
        </div>
        {refreshMessage && <p role="status" className="mb-3 text-xs text-muted-foreground">{refreshMessage}</p>}
        {activeSection === "readme" && <Readme repository={repository} />}
      </div>
      <div id="detail-personal" hidden={activeSection !== "personal"}><PersonalEditor repository={repository} session={session} onSaved={onSaved} /></div>
      <div id="detail-suggestions" hidden={activeSection !== "suggestions"}>
        <PendingSuggestions repository={repository} revision={revision} lists={lists} session={session} onApplied={onSaved} />
      </div>
    </article>
  );
}

function ProjectOverview({ repository, lists }: { repository: Repository; lists: GitHubList[] }) {
  return <dl className="grid gap-x-3 gap-y-3 text-sm leading-relaxed [grid-template-columns:auto_minmax(0,1fr)] [&>dt]:text-xs [&>dt]:leading-relaxed [&>dt]:font-semibold [&>dt]:text-muted-foreground [&>dd]:whitespace-pre-wrap [&>dd]:[overflow-wrap:anywhere]">
        <dt>官方介绍</dt>
        <dd>{repository.description || "暂无介绍"}</dd>
        <dt>AI 摘要</dt>
        <dd>
          {repository.enrichment?.summary || "尚未整理，可通过宿主 Agent 生成"}
          {repository.enrichment && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">依据：{sourceLabels(repository.enrichment.sources)} · 来源版本 {repository.enrichment.sourceVersion.slice(0, 10)}
            {repository.enrichment.sourceVersion !== repository.sourceVersion ? ' · 材料已变化，待更新' : ''}
            {repository.enrichment.containsPrivate ? ' · 含私有材料' : ''}{repository.enrichment.containsNotes ? ' · 含个人备注' : ''}</p>}
        </dd>
        <dt>Topics</dt>
        <dd>{repository.topics.join(" · ") || "无"}</dd>
        <dt>GitHub 分类</dt>
        <dd>
          {lists
            .filter((list) => repository.listIds.includes(list.id))
            .map((list) => list.name)
            .join(" / ") || "未分类"}
        </dd>
  </dl>;
}

function Readme({ repository }: { repository: Repository }) {
  const available = repository.readmeStatus === "available";
  return (
    <div>
      {!available && <p className="mb-3 text-sm text-muted-foreground">{repository.readmeStatus === "missing" ? "README 缺失" : repository.readmeStatus === "error" ? "README 读取失败" : "尚未取得 README"}</p>}
      {repository.readme && <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">正在排版 README…</p>}>
        <ReadmeMarkdown markdown={repository.readme} repositoryUrl={repository.url} />
      </Suspense>}
    </div>
  );
}

function MembershipEditor({ repository, lists, session, onApplied }: { repository: Repository; lists: GitHubList[]; session: string; onApplied: () => void }) {
  const [afterListIds, setAfterListIds] = useState(repository.listIds);
  const [message, setMessage] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const apply = async () => {
    if (applying) return;
    setApplying(true);
    setMessage('');
    try {
      const result = await writeRequest<{ receipts: Array<{ status: string; message: string }> }>('/api/management/apply', session, [{ type: 'membership', repositoryId: repository.id, beforeListIds: repository.listIds, afterListIds }]);
      setMessage(result.receipts.map((receipt) => receipt.message).join(' '));
      setDialogOpen(false);
      onApplied();
    } catch (cause) { setMessage(getErrorMessage(cause)); }
    finally { setApplying(false); }
  };
  const unchanged = afterListIds.length === repository.listIds.length && afterListIds.every((id) => repository.listIds.includes(id));
  return <section className="mt-6 grid min-w-0 gap-3 border-t border-border pt-5" aria-labelledby="membership-heading">
    <div className="grid gap-1">
      <h3 id="membership-heading" className="m-0 text-sm font-semibold text-foreground">GitHub 分类归属</h3>
      <p className="m-0 text-xs leading-relaxed text-muted-foreground">可保留多个分类；未勾选的归属会移出。</p>
    </div>
    <fieldset className="grid min-w-0 gap-1">
      <legend className="mb-1 text-xs font-semibold text-muted-foreground">选择分类</legend>
      {lists.map(list => <CheckboxField key={list.id} className="rounded-md px-2 hover:bg-muted/70" disabled={applying} checked={afterListIds.includes(list.id)} onCheckedChange={checked => setAfterListIds(current => checked ? [...current, list.id] : current.filter(id => id !== list.id))}>
        {list.name}{list.isPrivate ? <span className="text-muted-foreground"> · 私有</span> : null}
      </CheckboxField>)}
    </fieldset>
    <Button type="button" variant="outline" className="w-full whitespace-normal sm:w-fit" disabled={unchanged || applying} onClick={() => { setMessage(''); setDialogOpen(true); }}>预览分类变化</Button>
    <p role="status" className="m-0 text-xs leading-relaxed text-muted-foreground">{message}</p>
    <ConfirmationDialog open={dialogOpen} onOpenChange={open => { if (!applying) setDialogOpen(open); }} title="确认修改分类归属" description="远端归属若已变化，本次会停止并要求重新确认。" onConfirm={() => void apply()} loading={applying} loadingMessage="正在更新 GitHub 分类归属…">
      <p className="rounded-md bg-muted px-3 py-2 text-sm leading-relaxed">{repository.listIds.map(id => lists.find(list => list.id === id)?.name ?? id).join(' / ') || '无'} → {afterListIds.map(id => lists.find(list => list.id === id)?.name ?? id).join(' / ') || '无'}</p>
      {message && <ErrorAlert className="text-sm text-destructive">{message}</ErrorAlert>}
    </ConfirmationDialog>
  </section>;
}
