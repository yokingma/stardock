import { afterEach, expect, it, vi } from "vitest";
import { request } from "./api.js";

afterEach(() => vi.unstubAllGlobals());

it("reports a clear backend error when the dev proxy returns an empty 502 response", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 502 })));

  await expect(request("/api/bootstrap")).rejects.toThrow(
    "本地服务暂不可用（HTTP 502），请检查后端并重试。",
  );
});

it.each([
  { sync: null },
  { sync: { state: "complete", checkpoints: {} } },
  { sync: null, cachedAt: null, agentMaterialStatus: {} },
  { sync: { state: "complete", checkpoints: {} }, cachedAt: null, agentMaterialStatus: { needsEnrichment: 0 } },
  { sync: { readmeProgress: { total: 1, completed: 0, failed: 0 } }, cachedAt: null, agentMaterialStatus: { needsEnrichment: 0 } },
])("rejects incomplete bootstrap before React receives it: %j", async (body) => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
  await expect(request("/api/bootstrap")).rejects.toThrow("请停止旧后端并重新启动工作台");
});

it.each([null, {
  readmeProgress: { total: 0, completed: 0, pending: 0, failed: 0 },
}])("accepts current bootstrap progress with sync %j", async (sync) => {
  const body = { sync, cachedAt: null, agentMaterialStatus: { needsEnrichment: 0 } };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
  await expect(request("/api/bootstrap")).resolves.toEqual(body);
});
