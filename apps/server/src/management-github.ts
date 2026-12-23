import { WorkbenchError, type GitHubList, type Repository } from '@gh-stars/core';
import { createGitHubReader, graphQLErrorCode, requestGitHub, requestGitHubResponse, record, type GitHubHttpResponse, type GitHubRequest } from './github.js';
import type { ManagementRemote, RemoteRepositoryState } from '@gh-stars/core';
import type { Page } from './sync.js';

const text = (value: unknown): string => { if (typeof value !== 'string') throw new WorkbenchError('INVALID_RESPONSE', 'GitHub returned an invalid text field.'); return value; };
const bool = (value: unknown): boolean => { if (typeof value !== 'boolean') throw new WorkbenchError('INVALID_RESPONSE', 'GitHub returned an invalid boolean field.'); return value; };
const listFrom = (value: unknown): GitHubList => { const item = record(value); return { id: text(item.id), name: text(item.name), description: item.description === null ? '' : text(item.description), isPrivate: bool(item.isPrivate), rule: '' }; };
function inputFields(key: string, value: unknown): string[] {
  if (typeof value === 'string') return ['-f', `${key}=${value}`];
  if (typeof value === 'boolean') return ['-F', `${key}=${value}`];
  if (Array.isArray(value)) return value.length === 0 ? ['-F', `${key}[]`] : value.flatMap((item: unknown) => inputFields(`${key}[]`, item));
  return Object.entries(record(value)).flatMap(([name, item]) => inputFields(`${key}[${name}]`, item));
}
function mutation(request: GitHubRequest, query: string, variables: Record<string, unknown>): Promise<Record<string, unknown>> {
  const args = ['api', '--hostname', 'github.com', 'graphql', '-f', `query=${query}`];
  for (const [key, value] of Object.entries(variables)) args.push(...inputFields(key, value));
  return request(args).then((value) => {
    const response = record(value);
    const code = graphQLErrorCode(response.errors);
    if (code) throw new WorkbenchError(code, 'GitHub could not complete the management operation.');
    return record(response.data);
  });
}
async function readAll<T>(fetchPage: (cursor: string | null) => Promise<Page<T>>): Promise<T[]> {
  const items: T[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await fetchPage(cursor);
    items.push(...page.items);
    if (!page.nextCursor) return items;
    if (cursors.has(page.nextCursor)) throw new WorkbenchError('GITHUB_PAGINATION_FAILED', 'GitHub pagination cursor repeated.');
    cursors.add(page.nextCursor);
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}
const MANAGEMENT_RETRY_DELAYS_MS = [1_000, 3_000] as const;
const RETRYABLE_READ_ERRORS = new Set(['GITHUB_RATE_LIMITED', 'GITHUB_SERVER_ERROR', 'GITHUB_NETWORK_ERROR']);
const LIST_LOOKUP_FALLBACK_ERRORS = new Set(['GITHUB_GRAPHQL_ERROR', 'GITHUB_REQUEST_FAILED']);
async function retryManagementRead<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await read(); } catch (error) {
      const delay = MANAGEMENT_RETRY_DELAYS_MS[attempt];
      if (!(error instanceof WorkbenchError) || !RETRYABLE_READ_ERRORS.has(error.code) || delay === undefined) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
}
export function createGitHubManagement(
  request: GitHubRequest = requestGitHub,
  requestResponse: (args: string[]) => Promise<GitHubHttpResponse> = requestGitHubResponse,
): ManagementRemote {
  const requestWithRetry = (args: string[]) => retryManagementRead(() => request(args));
  const reader = createGitHubReader(requestWithRetry);
  const getLists = async (): Promise<GitHubList[]> => (await readAll((cursor) => reader.getLists(cursor))).map((item) => ({ ...item, rule: '' }));
  const getListRepositoryIds = async (listId: string): Promise<string[]> => readAll((cursor) => reader.getListItems(listId, cursor));
  const getList = async (id: string): Promise<GitHubList | null> => {
    try {
      const response = record(await requestWithRetry(['api', '--hostname', 'github.com', 'graphql', '-f',
        'query=query($id:ID!){node(id:$id){... on UserList{id name description isPrivate}}}', '-f', `id=${id}`]));
      const code = graphQLErrorCode(response.errors);
      if (code) throw new WorkbenchError(code, 'GitHub could not read the category.');
      const node = record(response.data).node;
      return node === null ? null : listFrom(node);
    } catch (error) {
      if (!(error instanceof WorkbenchError) || !LIST_LOOKUP_FALLBACK_ERRORS.has(error.code)) throw error;
      const lists = await getLists();
      if (lists.some((list) => list.id === id)) throw error;
      return null;
    }
  };
  const getRepositoryStates = async (repositories: Repository[], listIds?: string[]): Promise<Record<string, RemoteRepositoryState>> => {
    const ids = listIds ?? (await getLists()).map((list) => list.id);
    const [memberships, stars] = await Promise.all([
      Promise.all(ids.map(async (id) => ({ id, members: await getListRepositoryIds(id) }))),
      Promise.allSettled(repositories.map((repository) => reader.getStarState(repository.id))),
    ]);
    return Object.fromEntries(repositories.map((repository, index) => {
      const star = stars[index];
      return [repository.id, {
        starred: star.status === 'fulfilled' ? star.value : null,
        listIds: memberships.filter(({ members }) => members.includes(repository.id)).map(({ id }) => id).sort(),
      }];
    }));
  };
  const getRepositoryState = async (repository: Repository): Promise<RemoteRepositoryState> =>
    (await getRepositoryStates([repository]))[repository.id];
  return {
    getAccount: () => reader.getAccount(),
    getLists,
    getListRepositoryIds,
    getListMembershipSnapshot: async (listId) => {
      const memberIds: string[] = [];
      const cursors = new Set<string>();
      let cursor: string | null = null;
      const capturedAt = new Date().toISOString();
      while (true) {
        try {
          const page = await reader.getListItems(listId, cursor);
          memberIds.push(...page.items);
          if (page.nextCursor === null)
            return { memberIds, complete: true, capturedAt };
          if (cursors.has(page.nextCursor))
            return { memberIds, complete: false, capturedAt, error: '来源分类成员分页重复，覆盖不完整。' };
          cursors.add(page.nextCursor);
          cursor = page.nextCursor;
        } catch {
          return { memberIds, complete: false, capturedAt, error: '来源分类成员读取未完成，覆盖不完整。' };
        }
      }
    },
    getRepositoryState,
    getRepositoryStates,
    setRepositoryLists: async (repository, listIds) => {
      await mutation(request, 'mutation($input:UpdateUserListsForItemInput!){updateUserListsForItem(input:$input){item{... on Repository{id}}}}', { input: { itemId: repository.id, listIds } });
    },
    unstar: async (repository) => {
      const response = await requestResponse(['--method', 'DELETE', `user/starred/${repository.nameWithOwner}`]);
      if (response.status !== 204) throw new WorkbenchError('GITHUB_WRITE_FAILED', 'GitHub did not confirm cancelling the Star.');
    },
    createList: async (input) => {
      const data = await mutation(request, 'mutation($input:CreateUserListInput!){createUserList(input:$input){list{id name description isPrivate}}}', { input });
      return listFrom(record(data.createUserList).list);
    },
    updateList: async (id, input) => {
      const data = await mutation(request, 'mutation($input:UpdateUserListInput!){updateUserList(input:$input){list{id name description isPrivate}}}', { input: { ...input, listId: id } });
      return listFrom(record(data.updateUserList).list);
    },
    deleteList: async (id) => { await mutation(request, 'mutation($input:DeleteUserListInput!){deleteUserList(input:$input){user{id}}}', { input: { listId: id } }); },
    getList,
  };
}
