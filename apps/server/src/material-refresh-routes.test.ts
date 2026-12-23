import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openStore } from '@gh-stars/core';
import { createApp } from './app.js';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

it('protects material refresh and routes either default scope or one selected repository', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'material-refresh-route-'));
  directories.push(directory);
  const store = openStore(join(directory, 'stars.sqlite'));
  const refreshMaterials = vi.fn(async (repositoryIds?: string[]) => ({ accepted: true, repositoryIds: repositoryIds ?? null }));
  const origin = 'http://127.0.0.1:4318';
  const app = createApp({ store, origin, materials: join(directory, 'public'), synchronize: async () => undefined, refreshMaterials });
  const bootstrap = await (await app.request(`${origin}/api/bootstrap`)).json() as { session: string };
  const send = (body: unknown, headers: Record<string, string> = { Origin: origin, 'X-Workbench-Session': bootstrap.session }) =>
    app.request(`${origin}/api/materials/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

  const defaultRefresh = await send({});
  expect(defaultRefresh.status).toBe(202);
  expect(await defaultRefresh.json()).toEqual({ accepted: true, repositoryIds: null });
  expect((await send({ repositoryId: 'R_1' })).status).toBe(202);
  expect(refreshMaterials.mock.calls).toEqual([[undefined], [ ['R_1'] ]]);
  expect((await send({}, { Origin: origin })).status).toBe(403);
  expect((await send({ repositoryId: 4 })).status).toBe(400);
  store.close();
});
