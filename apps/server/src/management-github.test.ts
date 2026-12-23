import { expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WorkbenchError, type Repository } from '@gh-stars/core';

const defaultResponse = vi.hoisted(() => vi.fn(async () => ({ status: 204, body: null })));
vi.mock('./github.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./github.js')>();
  return { ...actual, requestGitHubResponse: defaultResponse };
});

import { createGitHubManagement } from './management-github.js';

const REPOSITORY: Repository = {
  id: 'R_1', nameWithOwner: 'owner/tool', url: 'https://github.com/owner/tool',
  description: '', topics: [], language: 'TypeScript', isPrivate: false, isArchived: false,
  pushedAt: null, updatedAt: 'v1', starredAt: 'v1', isStarred: true,
  accessStatus: 'accessible', readme: '', readmeStatus: 'pending', readmeContainsPrivate: false,
  sourceVersion: 'v1', personal: { note: '', tags: [] }, enrichment: null, listIds: [],
};
const argumentValue = (args: string[], name: string): string | null =>
  args.find((argument) => argument.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;

it('loads every List and membership page before returning repository state', async () => {
  const calls: string[][] = [];
  const management = createGitHubManagement(async (args) => {
    calls.push(args);
    const query = argumentValue(args, 'query') ?? '';
    const cursor = argumentValue(args, 'cursor');
    const id = argumentValue(args, 'id');
    if (query.includes('viewerHasStarred')) return { data: { node: { viewerHasStarred: true } } };
    if (query.includes('lists(first:100')) return cursor
      ? { data: { viewer: { lists: { nodes: [{ id: 'L_3', name: 'Three', description: '', isPrivate: false }], pageInfo: { hasNextPage: false, endCursor: null } } } } }
      : { data: { viewer: { lists: { nodes: [{ id: 'L_1', name: 'One', description: '', isPrivate: false }, { id: 'L_2', name: 'Two', description: '', isPrivate: false }], pageInfo: { hasNextPage: true, endCursor: 'lists-2' } } } } };
    if (query.includes('items(first:100')) {
      if (id === 'L_1' && !cursor) return { data: { node: { items: { nodes: [{ id: 'R_OTHER' }], pageInfo: { hasNextPage: true, endCursor: 'items-2' } } } } };
      if (id === 'L_1') return { data: { node: { items: { nodes: [{ id: 'R_1' }], pageInfo: { hasNextPage: false, endCursor: null } } } } };
      if (id === 'L_2') return { data: { node: { items: { nodes: [{ id: 'R_1' }], pageInfo: { hasNextPage: false, endCursor: null } } } } };
      return { data: { node: { items: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } };
    }
    throw new Error(`Unexpected query: ${query}`);
  });

  await expect(management.getRepositoryState(REPOSITORY)).resolves.toEqual({ starred: true, listIds: ['L_1', 'L_2'] });
  expect(calls.filter((args) => (argumentValue(args, 'query') ?? '').includes('lists(first:100'))).toHaveLength(2);
  expect(calls.filter((args) => (argumentValue(args, 'query') ?? '').includes('items(first:100'))).toHaveLength(4);
});

it('uses the injected response request for the Star write endpoint', async () => {
  const responseRequest = vi.fn(async () => ({ status: 204, body: null }));
  const management = createGitHubManagement(async () => ({}), responseRequest);

  await management.unstar(REPOSITORY);

  expect(responseRequest).toHaveBeenCalledWith(['--method', 'DELETE', 'user/starred/owner/tool']);
});

it('verifies a deleted List with a targeted category read', async () => {
  const management = createGitHubManagement(async (args) => {
    const query = argumentValue(args, 'query') ?? '';
    if (!query.includes('node(id:$id)')) throw new Error(`Unexpected query: ${query}`);
    return { data: { node: null } };
  });

  await expect(management.getList('L_DELETED')).resolves.toBeNull();
});

it('confirms a category is absent when its node lookup errors and the full List query excludes it', async () => {
  const calls: string[] = [];
  const management = createGitHubManagement(async (args) => {
    const query = argumentValue(args, 'query') ?? '';
    calls.push(query);
    if (query.includes('node(id:$id)'))
      return { data: { node: null }, errors: [{ type: 'NOT_FOUND', message: 'The category no longer exists.' }] };
    if (query.includes('lists(first:100'))
      return { data: { viewer: { lists: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } };
    throw new Error(`Unexpected query: ${query}`);
  });

  await expect(management.getList('L_DELETED')).resolves.toBeNull();
  expect(calls).toHaveLength(2);
});

it('confirms absence after a generic node request failure only when the full List query succeeds', async () => {
  const calls: string[] = [];
  const management = createGitHubManagement(async (args) => {
    const query = argumentValue(args, 'query') ?? '';
    calls.push(query);
    if (query.includes('node(id:$id)'))
      throw new WorkbenchError('GITHUB_REQUEST_FAILED', 'GitHub request failed; check authentication, network and rate limits.');
    if (query.includes('lists(first:100'))
      return { data: { viewer: { lists: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } };
    throw new Error(`Unexpected query: ${query}`);
  });

  await expect(management.getList('L_DELETED')).resolves.toBeNull();
  expect(calls).toHaveLength(2);
});

it('preserves a category read error when the full List query still contains the category', async () => {
  const management = createGitHubManagement(async (args) => {
    const query = argumentValue(args, 'query') ?? '';
    if (query.includes('node(id:$id)'))
      return { data: { node: null }, errors: [{ type: 'NOT_FOUND', message: 'The category lookup failed.' }] };
    if (query.includes('lists(first:100'))
      return { data: { viewer: { lists: { nodes: [{ id: 'L_STILL_PRESENT', name: 'Keep', description: '', isPrivate: false }], pageInfo: { hasNextPage: false, endCursor: null } } } } };
    throw new Error(`Unexpected query: ${query}`);
  });

  await expect(management.getList('L_STILL_PRESENT')).rejects.toMatchObject({ code: 'GITHUB_GRAPHQL_ERROR' });
});

it('serializes mutation input as an object through the real gh CLI, including empty arrays', async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>);
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ data: { createUserList: { list: { id: 'L_NEW', name: '@file {owner}', description: 'false', isPrivate: false } }, updateUserListsForItem: { item: { id: 'R_1' } } } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No local test port');
    const endpoint = `http://127.0.0.1:${address.port}/graphql`;
    const management = createGitHubManagement(async (args) => {
      const localArgs = args.map((argument) => argument === 'graphql' ? endpoint : argument);
      const { stdout } = await promisify(execFile)('gh', localArgs, {
        env: { PATH: process.env.PATH, GH_TOKEN: 'local-test-token', GH_ENTERPRISE_TOKEN: 'local-test-token' },
        timeout: 5000,
      });
      return JSON.parse(stdout) as unknown;
    });
    await management.createList({ name: '@file {owner}', description: 'false', isPrivate: false });
    await management.setRepositoryLists(REPOSITORY, []);
    const inputs = bodies.map((body) => {
      const variables = body.variables as Record<string, unknown> | undefined;
      return variables?.input ?? body.input;
    });
    expect(inputs).toEqual([
      { name: '@file {owner}', description: 'false', isPrivate: false },
      { itemId: 'R_1', listIds: [] },
    ]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('shares membership scans across repositories and verifies only affected Lists', async () => {
  const reads: string[] = [];
  const management = createGitHubManagement(async (args) => {
    const query = argumentValue(args, 'query') ?? '';
    const id = argumentValue(args, 'id');
    if (query.includes('viewerHasStarred')) return { data: { node: { viewerHasStarred: true } } };
    if (query.includes('lists(first:100')) return { data: { viewer: { lists: {
      nodes: ['A', 'B', 'C'].map((listId) => ({ id: listId, name: listId, description: '', isPrivate: false })),
      pageInfo: { hasNextPage: false, endCursor: null },
    } } } };
    if (query.includes('items(first:100')) {
      reads.push(id!);
      return { data: { node: { items: { nodes: [{ id: 'R_1' }, { id: 'R_2' }], pageInfo: { hasNextPage: false, endCursor: null } } } } };
    }
    throw new Error('Unexpected request');
  });
  const repositories = [REPOSITORY, { ...REPOSITORY, id: 'R_2' }];
  expect(await management.getRepositoryStates?.(repositories)).toEqual({
    R_1: { starred: true, listIds: ['A', 'B', 'C'] },
    R_2: { starred: true, listIds: ['A', 'B', 'C'] },
  });
  expect(await management.getRepositoryStates?.(repositories, ['B'])).toEqual({
    R_1: { starred: true, listIds: ['B'] },
    R_2: { starred: true, listIds: ['B'] },
  });
  expect(reads).toEqual(['A', 'B', 'C', 'B']);
});

it('retries transient management reads finitely and never repeats mutations blindly', async () => {
  vi.useFakeTimers();
  try {
    let reads = 0;
    let writes = 0;
    const management = createGitHubManagement(async (args) => {
      const query = argumentValue(args, 'query') ?? '';
      if (query.startsWith('mutation')) { writes++; throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'lost response'); }
      reads++;
      if (reads < 3) throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'transient');
      return { data: { viewer: { lists: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } };
    });
    const read = management.getLists();
    await vi.runAllTimersAsync();
    await expect(read).resolves.toEqual([]);
    expect(reads).toBe(3);
    await expect(management.setRepositoryLists(REPOSITORY, [])).rejects.toMatchObject({ code: 'GITHUB_NETWORK_ERROR' });
    expect(writes).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

it('returns partial retirement membership coverage after a later page fails', async () => {
  let page = 0;
  const management = createGitHubManagement(async (args) => {
    const query = argumentValue(args, 'query') ?? '';
    if (!query.includes('items(first:100')) throw new Error(`Unexpected query: ${query}`);
    page++;
    if (page === 1) return { data: { node: { items: { nodes: [{ id: 'R_1' }],
      pageInfo: { hasNextPage: true, endCursor: 'next' } } } } };
    throw new WorkbenchError('GITHUB_NETWORK_ERROR', 'temporary read failure');
  });

  await expect(management.getListMembershipSnapshot?.('L_1')).resolves.toMatchObject({
    memberIds: ['R_1'], complete: false, error: '来源分类成员读取未完成，覆盖不完整。',
  });
  expect(page).toBe(4);
});
