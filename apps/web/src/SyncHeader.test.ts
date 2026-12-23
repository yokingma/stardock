import { expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { projectSyncProgress, shouldAutoSynchronize } from "./sync-progress.js";
import { SyncDetails } from "./SyncDetails.js";
import { SYNC_CONFIRMATION_COPY, SyncHeader } from "./SyncHeader.js";
import { AiMaterialStatus } from "./AiMaterialStatus.js";
import type { Bootstrap } from "./api.js";

const base: Bootstrap = {
  session: "session",
  account: { id: "1", login: "star-user" },
  lists: [{ id: "L_1", name: "Tools", description: "", isPrivate: false, rule: "" }],
  count: 28,
  languages: [],
  tags: [],
  sync: {
    id: 4,
    startedAt: "2026-12-11T10:00:00.000Z",
    finishedAt: null,
    state: "running",
    updatedAt: "2026-12-11T10:01:00.000Z",
    retryStatus: null,
    readmeState: "pending",
    readmeProgress: { total: 12, completed: 4, failed: 1, pending: 7 },
    starsComplete: false,
    listsComplete: false,
    checkpoints: {
      stars: { cursor: "next", pages: 3, count: 28 },
      lists: { cursor: null, pages: 1, count: 1 },
      "list:L_1": { cursor: null, pages: 2, count: 7 },
    },
    error: null,
  },
  exportError: null,
  syncError: null,
  cachedAt: "2026-12-10T12:00:00.000Z",
  agentMaterialStatus: { needsEnrichment: 9 },
};

it("uses the project logo in the workbench header", () => {
  vi.stubGlobal("document", { fullscreenElement: null, fullscreenEnabled: true });
  try {
    const html = renderToStaticMarkup(createElement(SyncHeader, {
      data: base,
      error: "",
      onSync: () => undefined,
      onRefreshMaterials: () => undefined,
    }));
    expect(html).toContain('src="/brand/logo.png"');
    expect(html).toContain('alt=""');
    expect(html).toContain(">StarDock</h1>");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("exposes AI material status from the top action area", () => {
  const html = renderToStaticMarkup(createElement(AiMaterialStatus, { count: base.agentMaterialStatus.needsEnrichment }));
  expect(html).toContain("AI 待整理 9");
  expect(renderToStaticMarkup(createElement(AiMaterialStatus, { count: 0 }))).toContain("AI 整理已就绪");
});

it("explains GitHub snapshot sync and default README refresh before confirmation", () => {
  expect(SYNC_CONFIRMATION_COPY.sync.title).toBe("确认同步 GitHub");
  expect(SYNC_CONFIRMATION_COPY.sync.description).toContain("只读");
  expect(SYNC_CONFIRMATION_COPY.sync.points.join(" ")).toContain("不会修改 GitHub");
  expect(SYNC_CONFIRMATION_COPY.materials.title).toBe("确认刷新待补充资料");
  expect(SYNC_CONFIRMATION_COPY.materials.points.join(" ")).toContain("不会强制重新获取全部 README");
});

it("projects independent snapshot and README progress without a cross-stage percentage", () => {
  const progress = projectSyncProgress(base);
  expect(progress.snapshot).toEqual({ pages: 6, projects: 28, lists: 1, memberships: 7 });
  expect(progress.readme).toEqual({ completed: 4, pending: 7, failed: 1, percent: null });
  expect(progress.snapshotPercent).toBeNull();
  expect(progress.aiPending).toBe(9);
  expect(progress.summary).toContain("快照同步中");
  expect(progress.status).toEqual({ kind: "running", label: "同步中", detail: "Stars · 已处理 3 页 · 已发现 28 个项目" });
});

it("does not invent totals for an incomplete snapshot and labels interrupted cached data", () => {
  const progress = projectSyncProgress({ ...base, sync: { ...base.sync!, state: "interrupted", retryStatus: null } });
  expect(progress.snapshotPercent).toBeNull();
  expect(progress.summary).toBe("同步已中断，已有缓存仍可浏览");
  expect(progress.status).toEqual({ kind: "interrupted", label: "同步已中断", detail: "已有缓存仍可浏览 · 点击上方按钮重新开始" });
});

it("distinguishes completed snapshot from partial README enrichment", () => {
  const progress = projectSyncProgress({
    ...base,
    sync: { ...base.sync!, state: "complete", finishedAt: "2026-12-11T10:02:00.000Z", readmeState: "partial", readmeProgress: { total: 12, completed: 10, failed: 2, pending: 0 }, starsComplete: true, listsComplete: true },
  });
  expect(progress.summary).toBe("收藏已同步，部分 README 补充失败");
  expect(progress.readme.percent).toBe(100);
  expect(progress.status).toEqual({ kind: "complete", label: "收藏已同步", detail: "README 有 2 项失败 · 其余资料可用" });
});

it("automatically synchronizes only the first empty workbench", () => {
  expect(shouldAutoSynchronize(null, false)).toBe(false);
  const firstVisit = { ...base, cachedAt: null, sync: null };
  expect(shouldAutoSynchronize(firstVisit, false)).toBe(true);
  expect(shouldAutoSynchronize(firstVisit, true)).toBe(false);
  expect(shouldAutoSynchronize({ ...firstVisit, syncError: "Previous worker failed" }, false)).toBe(false);
  expect(shouldAutoSynchronize({ ...base, sync: null }, false)).toBe(false);
  for (const state of ["running", "complete", "failed", "interrupted"] as const) {
    const recorded = { ...base, sync: { ...base.sync!, state } };
    expect(shouldAutoSynchronize(recorded, false)).toBe(false);
    expect(shouldAutoSynchronize({ ...recorded, cachedAt: null }, false)).toBe(false);
  }
});

it("describes snapshot phases without treating list discovery as membership completion", () => {
  const lists = { ...base, sync: { ...base.sync!, starsComplete: true, listsComplete: false, checkpoints: { ...base.sync!.checkpoints, lists: { cursor: "next", pages: 1, count: 1 } } } };
  expect(projectSyncProgress(lists).status.detail).toBe("分类 · 已处理 1 页 · 已发现 1 个分类");
  const memberships = { ...base, sync: { ...base.sync!, starsComplete: true } };
  expect(projectSyncProgress(memberships).status.detail).toBe("分类归属 · 已处理 7 条归属");
  const verifying = { ...base, sync: { ...base.sync!, starsComplete: true, checkpoints: { stars: base.sync!.checkpoints.stars! } } };
  expect(projectSyncProgress(verifying).status.detail).toBe("Star 状态确认与分类准备 · 已发现 28 个项目");
  expect(projectSyncProgress({ ...memberships, sync: { ...memberships.sync, listsComplete: true } }).status.detail).toBe("正在完成快照 · 28 个项目 · 1 个分类");
});

it("keeps retry and README work distinct from snapshot completion", () => {
  const retry = { stage: "stars" as const, attempt: 2, nextAttemptAt: "2026-12-11T10:03:00Z" };
  expect(projectSyncProgress({ ...base, sync: { ...base.sync!, retryStatus: retry } }).status).toEqual({ kind: "running", label: "等待重试", detail: "第 2 次尝试 · Stars 快照" });
  const complete = { ...base, sync: { ...base.sync!, state: "complete" as const } };
  expect(projectSyncProgress(complete).status.detail).toBe("README 补充中 · 待处理 7 项");
  expect(projectSyncProgress({ ...complete, sync: { ...complete.sync, retryStatus: { ...retry, stage: "readme" } } }).status.detail).toContain("README 等待重试");
});


it("keeps snapshot completion visible while README waits to retry", () => {
  const progress = projectSyncProgress({ ...base, sync: { ...base.sync!, state: "complete", retryStatus: { stage: "readme", attempt: 2, nextAttemptAt: "2026-12-11T10:03:00Z" } } });
  expect(progress.summary).toBe("收藏快照已完成，README 等待重试");
  expect(progress.cachedAt).toBe("2026-12-10T12:00:00.000Z");
});

it("never presents failed task finish time as a complete cache timestamp", () => {
  const progress = projectSyncProgress({ ...base, cachedAt: null, sync: { ...base.sync!, state: "failed", finishedAt: "2026-12-11T10:02:00Z" } });
  expect(progress.cachedAt).toBeNull();
  expect(progress.summary).toBe("快照同步失败，已有缓存仍可浏览");
  expect(projectSyncProgress(null).summary).toBe("尚未同步");
});

it("shows README percentage only for the current complete snapshot", () => {
  const html = renderToStaticMarkup(createElement(SyncDetails, { data: base, error: "" }));
  expect(html).toContain("查看详情");
  expect(html).toContain("等待完整快照后增量补充");
  expect(html).not.toContain("<progress");
  const complete = { ...base, sync: { ...base.sync!, state: "complete" as const } };
  const ready = renderToStaticMarkup(createElement(SyncDetails, { data: complete, error: "" }));
  expect(ready).toContain('<progress');
  expect(ready).toContain('value="41"');
  expect(ready).toContain("含失败");
  const empty = { ...complete, sync: { ...complete.sync, readmeState: "complete" as const, readmeProgress: { total: 0, completed: 0, failed: 0, pending: 0 } } };
  expect(renderToStaticMarkup(createElement(SyncDetails, { data: empty, error: "" }))).not.toContain("<progress");
});

it("places retries and snapshot errors in their own stage", () => {
  const retry = { stage: "stars" as const, attempt: 2, nextAttemptAt: "2026-12-11T10:03:00Z" };
  const render = (data: Bootstrap) => renderToStaticMarkup(createElement(SyncDetails, { data, error: "" }));
  const snapshot = render({ ...base, sync: { ...base.sync!, retryStatus: retry } });
  const sections = snapshot.match(/<section[\s\S]*?<\/section>/g)!;
  expect(sections[0]).toContain("计划重试时间");
  expect(sections[1]).not.toContain("计划重试时间");
  const readme = render({ ...base, sync: { ...base.sync!, state: "complete", retryStatus: { ...retry, stage: "readme" } } }).match(/<section[\s\S]*?<\/section>/g)!;
  expect(readme[0]).not.toContain("计划重试时间");
  expect(readme[1]).toContain("计划重试时间");
  const failed = render({ ...base, sync: { ...base.sync!, state: "failed", error: "snapshot-error" } }).match(/<section[\s\S]*?<\/section>/g)!;
  expect(failed[0]).toContain("snapshot-error");
  expect(failed[1]).not.toContain("snapshot-error");
  const exported = render({ ...base, sync: { ...base.sync!, state: "complete", error: "export-error" } }).match(/<section[\s\S]*?<\/section>/g)!;
  expect(exported[1]).not.toContain("export-error");
});

it("shows README retry guidance in an accessible tooltip instead of the card body", () => {
  const partial = { ...base, sync: { ...base.sync!, state: "complete" as const, readmeState: "partial" as const } };
  const html = renderToStaticMarkup(createElement(SyncDetails, { data: partial, error: "" }));
  expect(html).toContain('role="tooltip"');
  expect(html).toContain('aria-describedby="readme-retry-guidance"');
  expect(html).toContain('其余资料可用，点击上方“刷新待补充资料”重试失败项目。');
  expect(html).not.toMatch(/<p[^>]*>其余资料可用，点击上方/);
});

it("renders idle and failed status with explicit recovery information", () => {
  expect(projectSyncProgress(null).status.kind).toBe("idle");
  const idle = renderToStaticMarkup(createElement(SyncDetails, { data: null, error: "" }));
  expect(idle).toContain("尚未同步");
  expect(idle).toContain("尚无同步快照");
  expect(projectSyncProgress({ ...base, sync: { ...base.sync!, state: "failed" } }).status.detail).toContain("已有缓存仍可浏览");
});
