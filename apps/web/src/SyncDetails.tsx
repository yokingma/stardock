import { CheckIcon, ChevronDownIcon, CircleAlertIcon } from "lucide-react";
import type { Bootstrap } from "./api.js";
import { formatSyncDate, projectSyncProgress, retryStageLabel } from "./sync-progress.js";
import type { SyncProgressView, SyncStatusSummary } from "./sync-progress.js";

interface Props { data: Bootstrap | null; error: string }
type Sync = NonNullable<Bootstrap["sync"]>;

const STATUS_TONES: Record<SyncStatusSummary["kind"], string> = {
  idle: "text-muted-foreground", running: "text-primary", complete: "text-muted-foreground",
  interrupted: "text-amber-700 dark:text-amber-300", failed: "text-destructive",
};

function StatusIcon({ kind, busy }: { kind: SyncStatusSummary["kind"]; busy: boolean }) {
  if (busy) return <span aria-hidden="true" className="size-3.5 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />;
  const Icon = kind === "complete" ? CheckIcon : CircleAlertIcon;
  return <Icon aria-hidden="true" className="size-3.5 shrink-0" />;
}

export function SyncDetails({ data, error }: Props) {
  const progress = projectSyncProgress(data);
  const sync = data?.sync;
  const busy = sync?.state === "running" || sync?.state === "complete" && sync.readmeState === "pending";
  return <>
    <span className="sr-only" role="status">{progress.summary}</span>
    <details className="sync-details group mt-3 max-h-[40dvh] overflow-auto border-t border-border/70 pt-2">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 rounded-md px-1 py-1.5 text-xs leading-relaxed hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className={`flex items-center gap-2 font-medium ${STATUS_TONES[progress.status.kind]}`}>
          <StatusIcon kind={progress.status.kind} busy={busy} />{progress.status.label}
        </span>
        <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{progress.status.detail}</span>
        <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
          {progress.cachedAt && <span>最近完整快照：<time dateTime={progress.cachedAt}>{formatSyncDate(progress.cachedAt)}</time></span>}
          <span className="flex items-center gap-1 whitespace-nowrap"><span className="group-open:hidden">查看详情</span><span className="hidden group-open:inline">收起详情</span><ChevronDownIcon aria-hidden="true" className="size-3.5 group-open:rotate-180" /></span>
        </span>
      </summary>
      {sync ? <div className="grid min-w-0 gap-2.5 pt-2.5 sm:grid-cols-2">
        <SnapshotStage sync={sync} progress={progress} />
        <ReadmeStage sync={sync} progress={progress} />
      </div> : <p className="px-1 pt-3 text-xs text-muted-foreground">尚无同步快照。开始同步后按阶段显示计数；已有本地资料仍可浏览。</p>}
      {(error || sync?.state === "complete" && sync.error) && <p className="pt-3 text-xs text-destructive [overflow-wrap:anywhere]">{error || sync?.error} 已有缓存仍可浏览。</p>}
    </details>
  </>;
}

function Counts({ items, columns }: { items: readonly (readonly [string, number])[]; columns: "three" | "four" }) {
  return <dl className={`grid gap-x-3 gap-y-2 ${columns === "four" ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
    {items.map(([label, value]) => <div key={label} className="min-w-0"><dt className="truncate text-[0.6875rem] text-muted-foreground">{label}</dt><dd className="mt-0.5 text-lg font-semibold leading-none tracking-tight tabular-nums text-foreground">{value}</dd></div>)}
  </dl>;
}

function ReadmeRetryTooltip() {
  return <span className="sync-tooltip-wrap">
    <button type="button" className="sync-tooltip-trigger" aria-label="查看 README 资料补充说明" aria-describedby="readme-retry-guidance">
      <span aria-hidden="true">i</span>
    </button>
    <span className="sync-tooltip" id="readme-retry-guidance" role="tooltip">其余资料可用，点击上方“刷新待补充资料”重试失败项目。</span>
  </span>;
}

function RetryNotice({ retry }: { retry: SyncProgressView["retry"] }) {
  if (!retry) return null;
  return <p className="mt-3 border-t border-border/70 pt-2 text-xs leading-relaxed text-muted-foreground">等待第 {retry.attempt} 次尝试 · {retryStageLabel(retry.stage)}<br />计划重试时间：{formatSyncDate(retry.nextAttemptAt)}。已有缓存仍可浏览。</p>;
}

function SnapshotStage({ sync, progress }: { sync: Sync; progress: SyncProgressView }) {
  const state = sync.state === "complete" ? "已完成" : sync.state === "running" ? "进行中" : sync.state === "interrupted" ? "已中断" : "失败";
  return <section className="sync-stage-card min-w-0 rounded-xl border border-border/70 bg-background/70 p-3.5">
    <div className="mb-3 flex items-start justify-between gap-3"><div className="flex min-w-0 items-center gap-2"><span aria-hidden="true" className="sync-stage-mark bg-primary/12 text-primary">↗</span><h2 className="truncate text-sm font-semibold tracking-tight">GitHub 快照</h2></div><span className="shrink-0 rounded-md bg-muted px-2 py-0.5 text-[0.6875rem] font-medium text-muted-foreground">{state}</span></div>
    <Counts columns="four" items={[["已读取页数", progress.snapshot.pages], ["项目", progress.snapshot.projects], ["分类", progress.snapshot.lists], ["分类归属", progress.snapshot.memberships]]} />
    <p className="mt-3 border-t border-border/60 pt-2.5 text-[0.6875rem] leading-relaxed text-muted-foreground">{sync.state === "complete" ? "Stars、分类和归属已保存。" : sync.state === "running" ? "总量尚未确认，按页更新计数。关闭页面不影响任务。" : "已有缓存仍可浏览，点击上方“重新开始同步”重跑快照。"}</p>
    <RetryNotice retry={progress.retry?.stage !== "readme" ? progress.retry : null} />
    {sync.state !== "complete" && sync.error && <p className="mt-2 text-xs text-destructive [overflow-wrap:anywhere]">{sync.error}</p>}
  </section>;
}

function ReadmeStage({ sync, progress }: { sync: Sync; progress: SyncProgressView }) {
  const ready = sync.state === "complete";
  const state = !ready ? "等待快照" : sync.retryStatus?.stage === "readme" ? "等待重试" : sync.readmeState === "pending" ? "补充中" : sync.readmeState === "partial" ? "部分失败" : "已完成";
  return <section className="sync-stage-card min-w-0 rounded-xl border border-border/70 bg-background/70 p-3.5">
    <div className="mb-3 flex items-start justify-between gap-3"><div className="flex min-w-0 items-center gap-2"><span aria-hidden="true" className="sync-stage-mark bg-accent text-accent-foreground">#</span><h2 className="truncate text-sm font-semibold tracking-tight">README 资料补充</h2></div><span className="flex shrink-0 items-center gap-1.5"><span className="rounded-md bg-muted px-2 py-0.5 text-[0.6875rem] font-medium text-muted-foreground">{state}</span>{ready && sync.readmeState === "partial" && <ReadmeRetryTooltip />}</span></div>
    {ready ? <>
      <Counts columns="three" items={[["已完成", progress.readme.completed], ["待处理", progress.readme.pending], ["失败", progress.readme.failed]]} />
      {progress.readme.percent !== null ? <div className="mt-3 space-y-1.5">
        <p className="flex flex-wrap justify-between gap-x-2 text-[0.6875rem] text-muted-foreground"><span>已处理进度（含失败）</span><span className="tabular-nums">{progress.readme.completed + progress.readme.failed} / {sync.readmeProgress.total} · {progress.readme.percent}%</span></p>
        <progress className="sync-progress" aria-label="README 已处理进度（含失败）" value={progress.readme.percent} max={100} />
      </div> : <p className="mt-3 border-t border-border/60 pt-2.5 text-[0.6875rem] text-muted-foreground">当前没有待补充的 README。</p>}
      <RetryNotice retry={progress.retry?.stage === "readme" ? progress.retry : null} />
    </> : <p className="border-t border-border/60 pt-2.5 text-[0.6875rem] leading-relaxed text-muted-foreground">等待完整快照后增量补充。已有资料仍可阅读，无需重复获取未变化的 README。</p>}
  </section>;
}
