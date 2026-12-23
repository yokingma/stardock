import { serve } from '@hono/node-server';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  confirmPlan,
  createMembershipPlan,
  openStore,
  readAgentMaterials,
  type ManagementRemote,
} from '@gh-stars/core';
import { createApp } from './app.js';
import { claimRuntime } from './runtime.js';
import { runManagementCli } from '../../cli/src/management-cli.js';

it('resumes a persisted confirmation through a new headless CLI session without another confirmation', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'resume-cli-'));
  let store = openStore(join(directory, 'stars.sqlite'));
  store.bindAccount({ id: 'U', login: 'owner' });
  store.saveRepository(
    {
      id: 'R',
      nameWithOwner: 'o/r',
      url: 'https://github.com/o/r',
      description: 'Tool',
      topics: [],
      language: '',
      isPrivate: false,
      isArchived: false,
      pushedAt: null,
      updatedAt: 'v1',
      starredAt: 'v1',
    },
    1,
  );
  store.saveLists([{ id: 'A', name: 'A', description: '', isPrivate: false }]);
  const material = readAgentMaterials(store, { ids: ['R'] }).items[0];
  const draft = createMembershipPlan(store, {
    repositoryId: 'R',
    contextId: material.contextId,
    afterListIds: ['A'],
    reason: 'Tool',
  });
  confirmPlan(store, draft.id, { version: 1, actionIds: [draft.actions[0].id] });
  store.close();
  store = openStore(join(directory, 'stars.sqlite'));
  const runtime = claimRuntime(directory);
  let origin = 'http://127.0.0.1:0';
  let writes = 0;
  let ids: string[] = [];
  const remote: ManagementRemote = {
      getRepositoryStates: async (repositories, listIds) => Object.fromEntries(await Promise.all(repositories.map(async (repository) => {
        const state = await remote.getRepositoryState(repository);
        return [repository.id, listIds ? { ...state, listIds: state.listIds.filter((id) => listIds.includes(id)) } : state];
      }))),
    getAccount: async () => ({ id: 'U', login: 'owner' }),
    getLists: async () => store.getLists(),
    getRepositoryState: async () => ({ starred: true, listIds: ids }),
    setRepositoryLists: async (_r, next) => {
      writes++;
      ids = next;
    },
    getListRepositoryIds: async () => [],
    unstar: async () => undefined,
    createList: async () => {
      throw Error('unexpected');
    },
    updateList: async () => {
      throw Error('unexpected');
    },
    deleteList: async () => undefined,
    getList: async () => null,
  };
  const appOptions = {
    store,
    get origin() {
      return origin;
    },
    runtimeId: runtime.instanceId,
    materials: join(directory, 'public'),
    management: remote,
    synchronize: async () => ({ state: 'complete' }),
  };
  let app = createApp(appOptions);
  let ready: () => void = () => undefined;
  const listening = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const server = serve({ fetch: (request) => app.fetch(request), hostname: '127.0.0.1', port: 0 }, (info) => {
    origin = `http://127.0.0.1:${info.port}`;
    app = createApp(appOptions);
    runtime.publish(origin);
    ready();
  });
  try {
    await listening;
    const path = join(directory, 'resume.json');
    writeFileSync(path, JSON.stringify({ version: 1 }));
    expect(await runManagementCli(['plan', 'read', draft.id], directory)).toMatchObject({
      status: 'confirmed',
      version: 1,
    });
    const results = await Promise.all([
      runManagementCli(['plan', 'resume', draft.id, path], directory),
      runManagementCli(['plan', 'resume', draft.id, path], directory),
    ]);
    expect(results).toEqual([
      expect.objectContaining({ plan: expect.objectContaining({ status: 'complete' }) }),
      expect.objectContaining({ plan: expect.objectContaining({ status: 'complete' }) }),
    ]);
    expect(writes).toBe(1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    runtime.release();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
