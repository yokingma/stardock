import type { Account, GitHubList, SyncStatus } from "@gh-stars/core";
import type { AgentMaterialStatus } from "@gh-stars/core";
export interface Bootstrap {
  session: string;
  account: Account | null;
  lists: GitHubList[];
  count: number;
  languages: string[];
  tags: string[];
  sync: SyncStatus | null;
  cachedAt: string | null;
  exportError: string | null;
  syncError: string | null;
  agentMaterialStatus: Pick<AgentMaterialStatus, "needsEnrichment">;
}
const BOOTSTRAP_VERSION_ERROR = "本地服务与页面的数据格式不匹配，请停止旧后端并重新启动工作台，然后刷新页面。";
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isCount = (value: unknown): boolean =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function validateBootstrapProgress(body: unknown): void {
  if (!isRecord(body)
    || !(body.cachedAt === null || typeof body.cachedAt === "string")
    || !isRecord(body.agentMaterialStatus)
    || !isCount(body.agentMaterialStatus.needsEnrichment)) {
    throw new Error(BOOTSTRAP_VERSION_ERROR);
  }
  if (body.sync === null) return;
  const progress = isRecord(body.sync) ? body.sync.readmeProgress : null;
  if (!isRecord(progress)
    || ![progress.total, progress.completed, progress.pending, progress.failed].every(isCount)) {
    throw new Error(BOOTSTRAP_VERSION_ERROR);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const raw = await response.text();
  let body: unknown = null;
  if (raw.trim()) {
    try {
      body = JSON.parse(raw) as unknown;
    } catch {
      throw new Error(
        response.ok
          ? "本地服务返回了无效 JSON，请重试。"
          : `请求失败（HTTP ${response.status}），请重试。`,
      );
    }
  }
  if (!response.ok) {
    const message =
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : [502, 503, 504].includes(response.status)
          ? `本地服务暂不可用（HTTP ${response.status}），请检查后端并重试。`
          : `请求失败（HTTP ${response.status}），请重试。`;
    throw new Error(message);
  }
  if (body === null) throw new Error("本地服务返回空响应，请重试。");
  if (path === "/api/bootstrap") validateBootstrapProgress(body);
  return body as T;
}
export const writeRequest = <T>(
  path: string,
  session: string,
  body: unknown,
  method = "POST",
) =>
  request<T>(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-Workbench-Session": session,
    },
    body: JSON.stringify(body),
  });
export const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "本地请求失败，请重试。";
