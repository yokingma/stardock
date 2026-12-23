import { registerPlanResumeRoutes } from './plan-resume-routes.js';
import { registerBatchPlanRoutes } from './batch-plan-routes.js';
import { registerCreateListPlanRoutes } from './create-list-plan-routes.js';
import { registerListPlanRoutes } from './list-plan-routes.js';
import { registerEmptyListCleanupRoutes } from './empty-list-cleanup-routes.js';
import { registerNativeExecutionRoutes } from './native-execution-routes.js';
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { registerPlanRoutes } from "./plan-routes.js";
import {
  regenerateMaterials,
  searchRepositories,
  applyManagementOperations,
  WorkbenchError,
  type ManagementOperation,
  type ManagementRemote,
  type Suggestion,
  type SuggestionChange,
  type Store,
  type PersonalMaterial,
  getAgentMaterialStatus,
} from "@gh-stars/core";

export interface AppOptions {
  store: Store;
  origin: string;
  materials: string;
  synchronize: () => Promise<unknown>;
  refreshMaterials?: (repositoryIds?: string[]) => Promise<unknown>;
  management?: ManagementRemote;
  runtimeId?: string;
  stopRuntime?: () => void;
}
const MAX_NOTE_LENGTH = 20_000;
const MAX_TAGS = 100;
const MAX_TAG_LENGTH = 100;
const MAX_LIST_MEMBERSHIP_PREVIEW = 100_000;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
function parsePersonal(value: unknown): PersonalMaterial {
  if (
    !isRecord(value) ||
    typeof value.note !== "string" ||
    value.note.length > MAX_NOTE_LENGTH ||
    !Array.isArray(value.tags) ||
    value.tags.length > MAX_TAGS ||
    !value.tags.every(
      (tag: unknown) =>
        typeof tag === "string" &&
        tag.trim().length > 0 &&
        tag.length <= MAX_TAG_LENGTH,
    )
  ) {
    throw new WorkbenchError(
      "INVALID_INPUT",
      "备注须为文本（最多 20000 字），标签须为非空文本列表（最多 100 项，每项 100 字）。",
    );
  }
  return {
    note: value.note,
    tags: [...new Set((value.tags as string[]).map((tag) => tag.trim()))],
  };
}
function configureGuards(app: Hono, origin: string, session: string): void {
  app.use("*", async (context, next) => {
    const host = context.req.header("host");
    if (
      new URL(context.req.url).origin !== origin ||
      (host && host !== new URL(origin).host) ||
      context.req.header("sec-fetch-site") === "cross-site"
    )
      return context.json({ error: "拒绝非本机同源请求。" }, 403);
    const unsafe = !["GET", "HEAD", "OPTIONS"].includes(context.req.method);
    if (
      unsafe &&
      (context.req.header("origin") !== origin ||
        context.req.header("x-workbench-session") !== session)
    )
      return context.json(
        { error: "请求来源或本地会话无效，请刷新工作台。" },
        403,
      );
    context.header("X-Content-Type-Options", "nosniff");
    context.header("Referrer-Policy", "no-referrer");
    context.header("Cache-Control", "no-store");
    await next();
  });
  app.onError((error, context) => {
    if (error instanceof WorkbenchError)
      return context.json(
        { error: error.message, code: error.code },
        error.code === "NOT_FOUND" ? 404 : 400,
      );
    if (error instanceof SyntaxError)
      return context.json({ error: "请求不是有效 JSON。" }, 400);
    return context.json(
      { error: "本地操作失败，请重试；已有资料仍保留。" },
      500,
    );
  });
}
function isManagementOperation(value: unknown): value is ManagementOperation {
  if (!isRecord(value) || typeof value.type !== "string") return false;
  if (value.type === "unstar") return isId(value.repositoryId);
  if (value.type === "membership") return isId(value.repositoryId) && isStringArray(value.beforeListIds) && isStringArray(value.afterListIds);
  if (value.type === "create-list") return isListInput(value.list);
  if (value.type === "update-list") return isId(value.id) && isListInput(value.before) && isListInput(value.after);
  if (value.type === "delete-list") return isId(value.id) && isListInput(value.before) && isStringArray(value.beforeRepositoryIds, MAX_LIST_MEMBERSHIP_PREVIEW);
  return false;
}
function isId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256;
}
function isListInput(value: unknown): boolean {
  return isRecord(value) && typeof value.name === "string" && value.name.trim().length > 0 && value.name.length <= 100
    && typeof value.description === "string" && value.description.length <= 2000 && typeof value.isPrivate === "boolean";
}
function isStringArray(value: unknown, max = 100): value is string[] {
  return Array.isArray(value) && value.length <= max && value.every((item) => typeof item === "string" && item.length > 0) && new Set(value).size === value.length;
}
function sameValues(first: string[], second: string[]): boolean {
  return first.length === second.length && first.every((value) => second.includes(value));
}
function validateSuggestionOverride(suggestion: Suggestion, value: unknown, store: Store): SuggestionChange {
  if (!isRecord(value) || value.type !== suggestion.change.type) throw new WorkbenchError("INVALID_INPUT", "调整类型不能与原建议不同。");
  const original = suggestion.change;
  if (original.type === "classification" && value.type === "classification") {
    if (!isStringArray(value.beforeListIds) || !sameValues(value.beforeListIds, original.beforeListIds) || !isStringArray(value.afterListIds) || typeof value.uncertain !== "boolean") throw new WorkbenchError("INVALID_INPUT", "分类建议的原归属或新归属无效。");
    const listIds = new Set(store.getLists().map((list) => list.id));
    if (value.afterListIds.some((id) => !listIds.has(id))) throw new WorkbenchError("INVALID_INPUT", "分类建议包含不存在的分类。");
    return { type: "classification", beforeListIds: original.beforeListIds, afterListIds: value.afterListIds, uncertain: value.uncertain };
  }
  if (original.type === "tags" && value.type === "tags") {
    if (!isStringArray(value.beforeTags) || !sameValues(value.beforeTags, original.beforeTags) || !isStringArray(value.afterTags) || value.afterTags.some((tag) => !tag.trim() || tag.length > 100)) throw new WorkbenchError("INVALID_INPUT", "本地标签建议无效。");
    return { type: "tags", beforeTags: original.beforeTags, afterTags: value.afterTags.map((tag) => tag.trim()) };
  }
  if (original.type === "rule" && value.type === "rule") {
    if (value.listId !== original.listId || value.beforeRule !== original.beforeRule || typeof value.afterRule !== "string" || value.afterRule.length > 6000) throw new WorkbenchError("INVALID_INPUT", "分类规则建议无效。");
    return { type: "rule", listId: original.listId, beforeRule: original.beforeRule, afterRule: value.afterRule };
  }
  if (original.type === "new-list" && value.type === "new-list") {
    if (!isListInput({ name: value.name, description: value.description, isPrivate: value.isPrivate })) throw new WorkbenchError("INVALID_INPUT", "新分类建议无效。");
    return { type: "new-list", name: value.name as string, description: value.description as string, isPrivate: value.isPrivate as boolean };
  }
  if (original.type === "cleanup" && value.type === "cleanup") return original;
  throw new WorkbenchError("INVALID_INPUT", "此类型的建议不支持编辑。");
}
interface SuggestionApplyItem {
  id: string;
  change: SuggestionChange;
  suggestion: Suggestion;
}
interface SuggestionApplyReceipt {
  id: string;
  status: string;
  message: string;
}
function parseSuggestionApplyItems(value: unknown, store: Store): SuggestionApplyItem[] {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length === 0 || value.items.length > 100) {
    throw new WorkbenchError("INVALID_INPUT", "items 必须是 1 至 100 项建议及审核后调整的数组。");
  }
  const ids = value.items.map((item) => isRecord(item) ? item.id : null);
  if (!ids.every((id) => typeof id === "string") || new Set(ids).size !== ids.length) {
    throw new WorkbenchError("INVALID_INPUT", "每项建议都必须带有互不重复的 ID。");
  }
  const suggestions = store.getSuggestions(undefined, true);
  return value.items.map((item, index) => {
    const id = ids[index] as string;
    const suggestion = suggestions.find((candidate) => candidate.id === id);
    if (!suggestion || store.isAdjustmentSuppressed(suggestion)) {
      throw new WorkbenchError("INVALID_INPUT", "所选建议不存在或已标记为不再建议。");
    }
    if (!isRecord(item) || !("change" in item)) {
      throw new WorkbenchError("INVALID_INPUT", "每项建议都必须包含审核后的调整内容。");
    }
    return { id, suggestion, change: validateSuggestionOverride(suggestion, item.change, store) };
  });
}
function suggestionStaleness(item: SuggestionApplyItem, store: Store): string | null {
  const repository = store.getRepository(item.suggestion.repositoryId);
  if (!repository) return "项目已不在本地资料中，请重新同步后审核。";
  if (repository.sourceVersion !== item.suggestion.sourceVersion) return "建议依据的项目资料已变化，请重新审核。";
  const change = item.change;
  switch (change.type) {
    case "classification":
      if (!repository.isStarred || repository.accessStatus !== "accessible") return "项目收藏或访问状态尚未确认，请同步后重新审核。";
      if (!sameValues(repository.listIds, change.beforeListIds)) return "项目本地分类已变化，请重新审核。";
      if (change.afterListIds.some((listId) => !store.getLists().some((list) => list.id === listId))) return "目标分类已不存在，请刷新后重新审核。";
      if (change.uncertain) return "此建议仍标记为待判断，未应用。";
      return null;
    case "tags":
      return sameValues(repository.personal.tags, change.beforeTags) ? null : "项目本地标签已变化，请重新审核。";
    case "rule": {
      const list = store.getLists().find((candidate) => candidate.id === change.listId);
      return list?.rule === change.beforeRule ? null : "分类规则已变化，请重新审核。";
    }
    case "cleanup":
      return repository.isStarred && repository.accessStatus === "accessible" ? null : "项目收藏或访问状态尚未确认，请同步后重新审核。";
    case "new-list":
      return null;
  }
}
function registerCollectionRoutes(
  app: Hono,
  options: AppOptions,
  session: string,
): void {
  app.get("/api/bootstrap", (context) => {
    const repositories = options.store
      .getRepositories()
      .filter((repository) => repository.isStarred);
    return context.json({
      session,
      account: options.store.getAccount(),
      lists: options.store.getLists(),
      count: repositories.length,
      languages: [
        ...new Set(
          repositories.map((repository) => repository.language).filter(Boolean),
        ),
      ].sort(),
      tags: [
        ...new Set(
          repositories.flatMap((repository) => repository.personal.tags),
        ),
      ].sort(),
      sync: options.store.getSyncStatus(),
      cachedAt: options.store.getLastCompletedSyncStatus()?.finishedAt ?? null,
      syncError: options.store.getSetting("syncError") || null,
      exportError: options.store.getSetting("exportError") || null,
      agentMaterialStatus: { needsEnrichment: getAgentMaterialStatus(options.store).needsEnrichment },
    });
  });
  app.get("/api/search", (context) =>
    context.json(
      searchRepositories(options.store.getRepositories(), {
        query: context.req.query("q"),
        listId: context.req.query("list"),
        tag: context.req.query("tag"),
        language: context.req.query("language"),
        unclassified: context.req.query("unclassified") === "true",
        archivedOnly: context.req.query("archived") === "true",
        inactiveBefore: context.req.query("inactiveBefore"),
        offset: Math.max(0, Number(context.req.query("offset")) || 0),
      }, options.store),
    ),
  );
  app.get("/api/repositories/:id", (context) =>
    context.json(options.store.requireRepository(context.req.param("id"))),
  );
  app.get("/api/suggestions", (context) => {
    const repositoryId = context.req.query("repository");
    const includeSuppressed = context.req.query("suppressed") === "true";
    const items = options.store.getSuggestions(repositoryId, true).filter((suggestion) =>
      options.store.isAdjustmentSuppressed(suggestion) === includeSuppressed,
    );
    return context.json({ items });
  });
  app.get("/api/list-summaries", (context) => {
    const repositories = options.store.getRepositories();
    const members = new Map<string, string[]>();
    for (const repository of repositories) for (const listId of repository.listIds) members.set(listId, [...members.get(listId) ?? [], repository.id]);
    return context.json({ items: options.store.getLists().map((list) => {
      const repositoryIds = members.get(list.id) ?? [];
      return { ...list, count: repositoryIds.length, repositoryIds };
    }) });
  });
  app.post("/api/suggestions/:id/suppress", async (context) => {
    const suggestion = options.store.getSuggestions(undefined, true).find((item) => item.id === context.req.param("id"));
    if (!suggestion) throw new WorkbenchError("NOT_FOUND", "建议不存在。");
    const body = await context.req.json<unknown>();
    if (!isRecord(body) || typeof body.suppressed !== "boolean") throw new WorkbenchError("INVALID_INPUT", "suppressed 必须是布尔值。");
    options.store.suppressAdjustment(suggestion, body.suppressed);
    return context.json({ suppressed: body.suppressed });
  });
  app.put("/api/repositories/:id/personal", async (context) => {
    const body = await context.req.json<unknown>();
    options.store.savePersonal(context.req.param("id"), parsePersonal(body));
    const exported = regenerateMaterials(options.store, options.materials);
    return context.json({
      repository: options.store.requireRepository(context.req.param("id")),
      exportError: exported.error,
    });
  });
  app.put("/api/lists/:id/rule", async (context) => {
    const body = await context.req.json<unknown>();
    if (!isRecord(body) || typeof body.rule !== "string" || body.rule.length > 6000 || typeof body.allowDefault !== "boolean") throw new WorkbenchError("INVALID_INPUT", "分类规则须为文本（最多 6000 字），并明确 Agent 默认读取权限。");
    options.store.saveListRule(context.req.param("id"), body.rule, body.allowDefault);
    return context.json({ list: options.store.getLists().find((list) => list.id === context.req.param("id")) });
  });
}
function registerSyncRoute(app: Hono, options: AppOptions, serialize: <T>(operation: () => Promise<T>) => Promise<T>): void {
  const state: { sync: Promise<unknown> | null } = { sync: null };
  app.post("/api/sync", (context) => {
    if (!state.sync) {
      options.store.setSetting("syncError", "");
      state.sync = serialize(options.synchronize)
        .catch(() => {
          options.store.setSetting(
            "syncError",
            "同步任务意外中断，已有本地资料保留，请重试。",
          );
        })
        .finally(() => {
          state.sync = null;
        });
    }
    return context.json({ accepted: true }, 202);
  });
}

function registerMaterialRefreshRoute(app: Hono, options: AppOptions, serialize: <T>(operation: () => Promise<T>) => Promise<T>): void {
  app.post('/api/materials/refresh', async (context) => {
    if (!options.refreshMaterials) throw new WorkbenchError('UNAVAILABLE', 'Project materials refresh is unavailable.');
    const body = await context.req.json<unknown>();
    if (!isRecord(body) || (body.repositoryId !== undefined && !isId(body.repositoryId))) {
      throw new WorkbenchError('INVALID_INPUT', 'Refresh request may include one valid repository ID.');
    }
    const repositoryIds = typeof body.repositoryId === 'string' ? [body.repositoryId] : undefined;
    const status = await serialize(() => options.refreshMaterials?.(repositoryIds) ?? Promise.resolve(null));
    return context.body(JSON.stringify(status), 202, { 'Content-Type': 'application/json' });
  });
}

function registerManagementRoutes(app: Hono, options: AppOptions, serialize: <T>(operation: () => Promise<T>) => Promise<T>): void {
  app.post("/api/management/apply", async (context) => {
    if (!options.management) throw new WorkbenchError("UNAVAILABLE", "GitHub 管理通道尚未连接。");
    const body = await context.req.json<unknown>();
    if (!Array.isArray(body) || body.length > 100 || !body.every(isManagementOperation)) throw new WorkbenchError("INVALID_INPUT", "管理操作必须是有效的最多 100 项对象数组。");
    const operations = body;
    const receipts = await serialize(() => applyManagementOperations(options.store, options.management as ManagementRemote, operations, options.materials));
    return context.json({ receipts });
  });
  app.post("/api/suggestions/apply", async (context) => {
    const body = await context.req.json<unknown>();
    const items = parseSuggestionApplyItems(body, options.store);
    const requiresRemote = items.some(({ change }) => ['classification', 'cleanup', 'new-list'].includes(change.type));
    if (requiresRemote && !options.management) throw new WorkbenchError("UNAVAILABLE", "GitHub 管理通道尚未连接。");
    const { receipts, exportError } = await serialize(async () => {
      const receiptById = new Map<string, SuggestionApplyReceipt>();
      const remoteOperations: Array<{ id: string; operation: ManagementOperation }> = [];
      let localMaterialsChanged = false;
      for (const item of items) {
        const suggestion = options.store.getSuggestions(undefined, true).find((candidate) => candidate.id === item.id);
        if (!suggestion || options.store.isAdjustmentSuppressed(suggestion)) {
          receiptById.set(item.id, { id: item.id, status: "rejected", message: "建议已变化或已标记为不再建议，请刷新后重新审核。" });
          continue;
        }
        const stale = suggestionStaleness(item, options.store);
        if (stale) {
          receiptById.set(item.id, { id: item.id, status: "rejected", message: stale });
          continue;
        }
        const change = item.change;
        if (change.type === "tags") {
          const repository = options.store.requireRepository(suggestion.repositoryId);
          options.store.savePersonal(suggestion.repositoryId, { note: repository.personal.note, tags: change.afterTags });
          options.store.deleteSuggestion(suggestion.id);
          localMaterialsChanged = true;
          receiptById.set(item.id, { id: item.id, status: "applied", message: "本地标签已应用。" });
        } else if (change.type === "rule") {
          const list = options.store.getLists().find((candidate) => candidate.id === change.listId);
          options.store.saveListRule(change.listId, change.afterRule, Boolean(list?.rulePublic));
          options.store.deleteSuggestion(suggestion.id);
          receiptById.set(item.id, { id: item.id, status: "applied", message: "本地分类规则已应用。" });
        } else if (change.type === "classification") {
          remoteOperations.push({ id: item.id, operation: { type: "membership", repositoryId: suggestion.repositoryId, beforeListIds: change.beforeListIds, afterListIds: change.afterListIds } });
        } else if (change.type === "cleanup") {
          remoteOperations.push({ id: item.id, operation: { type: "unstar", repositoryId: suggestion.repositoryId } });
        } else if (change.type === "new-list") {
          remoteOperations.push({ id: item.id, operation: { type: "create-list", list: { name: change.name, description: change.description, isPrivate: change.isPrivate } } });
        }
      }
      const remoteReceipts = remoteOperations.length > 0
        ? await applyManagementOperations(options.store, options.management as ManagementRemote, remoteOperations.map(({ operation }) => operation), options.materials)
        : [];
      remoteReceipts.forEach((receipt, index) => {
        const id = remoteOperations[index].id;
        if (receipt.status === "applied") options.store.deleteSuggestion(id);
        receiptById.set(id, { id, status: receipt.status, message: receipt.message });
      });
      const exported = localMaterialsChanged ? regenerateMaterials(options.store, options.materials) : { error: null };
      return { receipts: items.map(({ id }) => receiptById.get(id) as SuggestionApplyReceipt), exportError: exported.error };
    });
    return context.json({ receipts, exportError });
  });
}
export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  const session = randomUUID();
  let queue = Promise.resolve();
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = queue.then(operation, operation);
    queue = result.then(() => undefined, () => undefined);
    return result;
  };
  configureGuards(app, options.origin, session);
  app.get('/api/runtime', (context) => {
    if (!options.runtimeId || context.req.header('X-Workbench-Runtime') !== options.runtimeId) return context.json({ error: 'Runtime authentication failed.' }, 403);
    return context.json({ instanceId: options.runtimeId });
  });
  app.post('/api/runtime/stop', async (context) => {
    if (!options.stopRuntime) throw new WorkbenchError('UNAVAILABLE', 'Backend lifecycle is not connected.');
    context.header('Connection', 'close');
    await serialize(async () => { options.stopRuntime?.(); });
    return context.json({ stopping: true });
  });
  app.post('/api/headless/sync', async (context) => {
    await serialize(options.synchronize);
    const status = options.store.getSyncStatus();
    return context.json({ state: status?.state ?? null, startedAt: status?.startedAt ?? null, finishedAt: status?.finishedAt ?? null, error: status?.error ?? null });
  });
  registerCollectionRoutes(app, options, session);
  registerBatchPlanRoutes(app, options, serialize);
  registerPlanRoutes(app, options, serialize);
  registerPlanResumeRoutes(app, options, serialize);
  registerCreateListPlanRoutes(app, options, serialize);
  registerListPlanRoutes(app, options, serialize);
  registerEmptyListCleanupRoutes(app, options, serialize);
  registerNativeExecutionRoutes(app, options, serialize);
  registerManagementRoutes(app, options, serialize);
  registerMaterialRefreshRoute(app, options, serialize);
  registerSyncRoute(app, options, serialize);
  return app;
}
