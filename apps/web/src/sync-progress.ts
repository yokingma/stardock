import type { Bootstrap } from "./api.js";

export interface SyncProgressView {
  summary: string;
  status: SyncStatusSummary;
  snapshot: { pages: number; projects: number; lists: number; memberships: number };
  snapshotPercent: number | null;
  readme: { completed: number; pending: number; failed: number; percent: number | null };
  retry: { stage: string; attempt: number; nextAttemptAt: string } | null;
  cachedAt: string | null;
  aiPending: number;
}

export interface SyncStatusSummary {
  kind: "idle" | "running" | "interrupted" | "failed" | "complete";
  label: string;
  detail: string;
}

export function projectSyncProgress(data: Bootstrap | null): SyncProgressView {
  const sync = data?.sync;
  const checkpoints = Object.entries(sync?.checkpoints ?? {});
  const stars = sync?.checkpoints.stars;
  const readmeTotal = sync?.readmeProgress.total ?? 0;
  const readme = sync?.readmeProgress;
  const snapshot = {
    pages: checkpoints.reduce((sum, [, value]) => sum + value.pages, 0),
    projects: stars?.count ?? 0,
    lists: sync?.checkpoints.lists?.count ?? 0,
    memberships: checkpoints.filter(([key]) => key.startsWith("list:")).reduce((sum, [, value]) => sum + value.count, 0),
  };
  let summary = "尚未同步";
  if (sync?.state === "running") summary = sync.retryStatus ? `等待重试：${retryStageLabel(sync.retryStatus.stage)}` : "快照同步中，已有缓存仍可浏览";
  else if (sync?.state === "interrupted") summary = "同步已中断，已有缓存仍可浏览";
  else if (sync?.state === "failed") summary = "快照同步失败，已有缓存仍可浏览";
  else if (sync?.state === "complete" && sync.readmeState === "pending") summary = sync.retryStatus ? "收藏快照已完成，README 等待重试" : "收藏快照已完成，README 补充中";
  else if (sync?.state === "complete" && sync.readmeState === "partial") summary = "收藏已同步，部分 README 补充失败";
  else if (sync?.state === "complete") summary = "收藏与所需 README 已同步";
  const status = projectSyncStatus(data, snapshot);
  return {
    summary,
    status,
    snapshot,
    snapshotPercent: null,
    readme: {
      completed: readme?.completed ?? 0,
      pending: readme?.pending ?? 0,
      failed: readme?.failed ?? 0,
      percent: sync?.state === "complete" && readmeTotal > 0 ? Math.floor(((readme?.completed ?? 0) + (readme?.failed ?? 0)) / readmeTotal * 100) : null,
    },
    retry: sync?.retryStatus ?? null,
    cachedAt: data?.cachedAt ?? null,
    aiPending: data?.agentMaterialStatus.needsEnrichment ?? 0,
  };
}

function projectSyncStatus(data: Bootstrap | null, snapshot: SyncProgressView["snapshot"]): SyncStatusSummary {
  const sync = data?.sync;
  if (!sync) return { kind: "idle", label: "尚未同步", detail: "点击“同步 GitHub”获取收藏快照和项目资料" };
  if (sync.state === "running") {
    if (sync.retryStatus) return { kind: "running", label: "等待重试", detail: `第 ${sync.retryStatus.attempt} 次尝试 · ${retryStageLabel(sync.retryStatus.stage)}` };
    return { kind: "running", label: "同步中", detail: snapshotStageDetail(sync, snapshot) };
  }
  if (sync.state === "interrupted") return { kind: "interrupted", label: "同步已中断", detail: "已有缓存仍可浏览 · 点击上方按钮重新开始" };
  if (sync.state === "failed") return { kind: "failed", label: "快照同步失败", detail: "已有缓存仍可浏览 · 查看阶段详情了解错误" };
  if (sync.retryStatus) return { kind: "complete", label: "收藏快照已完成", detail: `README 等待重试 · 第 ${sync.retryStatus.attempt} 次尝试` };
  if (sync.readmeState === "pending") return { kind: "complete", label: "收藏快照已完成", detail: `README 补充中 · 待处理 ${sync.readmeProgress.pending} 项` };
  if (sync.readmeState === "partial") return { kind: "complete", label: "收藏已同步", detail: `README 有 ${sync.readmeProgress.failed} 项失败 · 其余资料可用` };
  return { kind: "complete", label: "收藏已同步", detail: `GitHub 快照 · ${snapshot.projects} 个项目 · ${snapshot.lists} 个分类` };
}

function snapshotStageDetail(sync: NonNullable<Bootstrap["sync"]>, snapshot: SyncProgressView["snapshot"]): string {
  if (!sync.starsComplete) return `Stars · 已处理 ${sync.checkpoints.stars?.pages ?? 0} 页 · 已发现 ${snapshot.projects} 个项目`;
  if (sync.listsComplete) return `正在完成快照 · ${snapshot.projects} 个项目 · ${snapshot.lists} 个分类`;
  const lists = sync.checkpoints.lists;
  if (!lists) return `Star 状态确认与分类准备 · 已发现 ${snapshot.projects} 个项目`;
  if (lists.cursor !== null) return `分类 · 已处理 ${lists.pages} 页 · 已发现 ${snapshot.lists} 个分类`;
  return `分类归属 · 已处理 ${snapshot.memberships} 条归属`;
}

export function retryStageLabel(stage: string): string {
  const labels: Record<string, string> = {
    account: "账号信息",
    stars: "Stars 快照",
    lists: "分类快照",
    "list-memberships": "分类归属",
    "star-verification": "Star 状态确认",
    readme: "README 资料补充",
  };
  return labels[stage] ?? "GitHub 请求";
}

export function shouldAutoSynchronize(data: Bootstrap | null, started: boolean): boolean {
  return Boolean(data && !started && data.cachedAt === null && data.sync === null && !data.syncError);
}

export function formatSyncDate(value: string | null): string {
  if (!value) return "暂无完整快照时间";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "暂无完整快照时间" : new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
