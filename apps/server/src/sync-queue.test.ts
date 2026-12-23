import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openStore } from '@gh-stars/core';
import { createApp } from './app.js';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

it('serializes browser and headless snapshot requests for one data directory', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'sync-queue-'));
  directories.push(directory);
  const store = openStore(join(directory, 'stars.sqlite'));
  let calls = 0;
  let active = 0;
  let maximumActive = 0;
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const app = createApp({
    store,
    origin: 'http://127.0.0.1:4318',
    materials: join(directory, 'public'),
    synchronize: async () => {
      calls += 1;
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      if (calls === 1) await firstGate;
      active -= 1;
    },
  });
  const origin = 'http://127.0.0.1:4318';
  const bootstrap = await (await app.request(`${origin}/api/bootstrap`)).json() as { session: string };
  const headers = { Origin: origin, 'X-Workbench-Session': bootstrap.session };

  const accepted = await app.request(`${origin}/api/sync`, { method: 'POST', headers });
  expect(accepted.status).toBe(202);
  for (let attempt = 0; attempt < 100 && calls === 0; attempt += 1) await new Promise<void>((resolve) => setTimeout(resolve, 1));
  const headless = app.request(`${origin}/api/headless/sync`, { method: 'POST', headers });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(calls).toBe(1);
  releaseFirst();
  await headless;
  expect(calls).toBe(2);
  expect(maximumActive).toBe(1);
  store.close();
});
