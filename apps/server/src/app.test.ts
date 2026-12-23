import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { openStore } from "@gh-stars/core";
import { createApp } from "./app.js";

const DIRECTORY = mkdtempSync(join(tmpdir(), "gh-stars-http-"));
const store = openStore(join(DIRECTORY, "stars.sqlite"));
const ORIGIN = "http://127.0.0.1:4318";
afterEach(() => {
  store.close();
  rmSync(DIRECTORY, { recursive: true, force: true });
});
it("protects local JSON writes and persists personal edits without network dependencies", async () => {
  const run = store.beginSync();
  store.saveRepository(
    {
      id: "R_1",
      nameWithOwner: "owner/tool",
      url: "https://github.com/owner/tool",
      description: "local tool",
      topics: [],
      language: "TypeScript",
      isPrivate: true,
      isArchived: false,
      pushedAt: null,
      updatedAt: "v1",
      starredAt: "2026-01-01",
    },
    run,
  );
  const app = createApp({
    store,
    origin: ORIGIN,
    materials: join(DIRECTORY, "public"),
    synchronize: async () => undefined,
  });
  const bootstrap = await (await app.request(`${ORIGIN}/api/bootstrap`)).json();
  const payload = { note: "personal reason", tags: ["keep"] };
  const write = (headers: Record<string, string>, body: unknown = payload) =>
    app.request(`${ORIGIN}/api/repositories/R_1/personal`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  expect(
    (
      await write({
        Origin: "https://evil.example",
        "X-Workbench-Session": bootstrap.session,
      })
    ).status,
  ).toBe(403);
  expect((await write({ Origin: ORIGIN })).status).toBe(403);
  expect(
    (
      await write(
        { Origin: ORIGIN, "X-Workbench-Session": bootstrap.session },
        { note: 3, tags: [] },
      )
    ).status,
  ).toBe(400);
  expect(
    (await write({ Origin: ORIGIN, "X-Workbench-Session": bootstrap.session }))
      .status,
  ).toBe(200);
  expect(store.requireRepository("R_1").personal).toEqual(payload);
  store.saveRepository(
    {
      id: "R_TAG",
      nameWithOwner: "owner/tag-match",
      url: "https://github.com/owner/tag-match",
      description: "",
      topics: [],
      language: "TypeScript",
      isPrivate: false,
      isArchived: false,
      pushedAt: null,
      updatedAt: "v1",
      starredAt: "2025-01-01",
    },
    store.getSyncStatus()!.id,
  );
  store.savePersonal("R_TAG", { note: "", tags: ["sqlite"] });
  store.saveRepository(
    {
      id: "R_README",
      nameWithOwner: "owner/readme-match",
      url: "https://github.com/owner/readme-match",
      description: "",
      topics: [],
      language: "TypeScript",
      isPrivate: false,
      isArchived: false,
      pushedAt: null,
      updatedAt: "v1",
      starredAt: "2026-03-01",
    },
    store.getSyncStatus()!.id,
  );
  store.saveReadme("R_README", "SQLite keyword index", "available");
  const result = await (
    await app.request(`${ORIGIN}/api/search?q=reason`)
  ).json();
  expect(result.total).toBe(1);
  const ranked = await (
    await app.request(`${ORIGIN}/api/search?q=sqlite`)
  ).json();
  expect(ranked.items.map((item: { id: string }) => item.id)).toEqual([
    "R_TAG",
    "R_README",
  ]);
  expect(
    (
      await app.request(`${ORIGIN}/api/bootstrap`, {
        headers: { Host: "evil.example" },
      })
    ).status,
  ).toBe(403);
  expect((await app.request(`${ORIGIN}/.data/stars.sqlite`)).status).toBe(404);
  const failing = createApp({
    store,
    origin: ORIGIN,
    materials: join(DIRECTORY, "public"),
    synchronize: async () => {
      throw new Error("network worker failed");
    },
  });
  const failingSession = await (
    await failing.request(`${ORIGIN}/api/bootstrap`)
  ).json();
  await failing.request(`${ORIGIN}/api/sync`, {
    method: "POST",
    headers: { Origin: ORIGIN, "X-Workbench-Session": failingSession.session },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const failedStatus = await (
    await failing.request(`${ORIGIN}/api/bootstrap`)
  ).json();
  expect(failedStatus.syncError).toContain("同步");
});
