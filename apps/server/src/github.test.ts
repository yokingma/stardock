import { expect, it } from 'vitest';
import { WorkbenchError } from '@gh-stars/core';
import { createGitHubReader, parseGitHubResponse } from './github.js';

it('uses explicit github.com and passes cursors as arguments while parsing repository metadata', async () => {
  const calls: string[][] = [];
  const reader = createGitHubReader(async (args) => {
    calls.push(args);
    return { data: { viewer: { starredRepositories: { edges: [{ starredAt: '2026-01-01', node: {
      id: 'R_1', nameWithOwner: 'owner/project', url: 'https://github.com/owner/project', description: null,
      isPrivate: true, isArchived: false, pushedAt: null, updatedAt: '2026-01-01', primaryLanguage: { name: 'Rust' },
      repositoryTopics: { nodes: [{ topic: { name: 'tools' } }] },
    } }], pageInfo: { hasNextPage: true, endCursor: 'cursor-2' } } } } };
  });
  const page = await reader.getStars('cursor-1');
  expect(page.items[0]).toMatchObject({ id: 'R_1', isPrivate: true, description: '', topics: ['tools'], language: 'Rust' });
  expect(page.nextCursor).toBe('cursor-2');
  expect(calls[0]).toContain('github.com');
  expect(calls[0]).toContain('cursor=cursor-1');
});

it('parses an empty 204 GitHub response without treating it as JSON', () => {
  expect(parseGitHubResponse('HTTP/2 204 No Content\r\ncontent-length: 0\r\n\r\n')).toEqual({ status: 204, body: null });
});

it('classifies GraphQL rate limiting as a retryable GitHub error without exposing response details', async () => {
  const reader = createGitHubReader(async () => ({ errors: [{ message: 'API rate limit exceeded for user data' }] }));
  await expect(reader.getAccount()).rejects.toMatchObject({
    code: 'GITHUB_RATE_LIMITED',
    message: expect.not.stringContaining('user data'),
  } satisfies Partial<WorkbenchError>);
});
