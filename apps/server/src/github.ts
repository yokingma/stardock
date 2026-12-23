import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WorkbenchError, type Account, type GitHubList, type RepositorySource } from '@gh-stars/core';
import type { GitHubReader, Page } from './sync.js';

const executeFile = promisify(execFile);
const API_TIMEOUT_MS = 60_000;
const API_MAX_BUFFER = 32 * 1024 * 1024;
const NETWORK_ERROR_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH']);
const GH_TRANSPORT_ERROR = /error connecting to api\.github\.com|dial tcp[^\r\n]*connection (?:refused|reset)|(?:get|post|head|put|delete|patch) "https:\/\/api\.github\.com\/[^\r\n]*(?:i\/o timeout|tls handshake timeout)/i;
export type GitHubRequest = (args: string[]) => Promise<unknown>;
export interface GitHubHttpResponse { status: number; body: unknown | null }
export function parseGitHubResponse(output: string): GitHubHttpResponse {
  const statusLine = output.match(/HTTP\/\S+\s+(\d{3})/);
  if (!statusLine) throw new WorkbenchError('INVALID_RESPONSE', 'GitHub response did not include a status.');
  const bodyText = output.split(/\r?\n\r?\n/).at(-1)?.trim() ?? '';
  return { status: Number(statusLine[1]), body: bodyText ? JSON.parse(bodyText) as unknown : null };
}
export const requestGitHubResponse = async (args: string[]): Promise<GitHubHttpResponse> => {
  try {
    const result = await executeFile('gh', ['api', '--hostname', 'github.com', '--include', ...args], { timeout: API_TIMEOUT_MS, maxBuffer: API_MAX_BUFFER });
    return parseGitHubResponse(result.stdout);
  } catch (error) {
    if (error instanceof WorkbenchError) throw error;
    throw new WorkbenchError('GITHUB_REQUEST_FAILED', 'GitHub request failed; check authentication, network and rate limits.');
  }
};
export const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WorkbenchError('INVALID_RESPONSE', 'Unexpected GitHub response.');
  return value as Record<string, unknown>;
};
const array = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) throw new WorkbenchError('INVALID_RESPONSE', 'Unexpected GitHub collection.');
  return value;
};
const string = (value: unknown): string => {
  if (typeof value !== 'string') throw new WorkbenchError('INVALID_RESPONSE', 'Expected GitHub text field.');
  return value;
};
const boolean = (value: unknown): boolean => {
  if (typeof value !== 'boolean') throw new WorkbenchError('INVALID_RESPONSE', 'Expected GitHub boolean field.');
  return value;
};

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
}

export function graphQLErrorCode(errors: unknown): string | undefined {
  if (!Array.isArray(errors) || errors.length === 0) return undefined;
  const entries = errors.map(objectValue);
  const types = entries.map((entry) => entry?.type ?? objectValue(entry?.extensions)?.code);
  if (types.includes('RATE_LIMITED') || entries.some((entry) =>
    typeof entry?.message === 'string' && /rate limit|secondary rate|abuse detection/i.test(entry.message)))
    return 'GITHUB_RATE_LIMITED';
  if (types.includes('INSUFFICIENT_SCOPES')) {
    const requiresUserScope = entries.some((entry, index) =>
      types[index] === 'INSUFFICIENT_SCOPES' && typeof entry?.message === 'string' &&
      /requires one of the following scopes:\s*\['user'\]/i.test(entry.message));
    return requiresUserScope ? 'GITHUB_USER_SCOPE_REQUIRED' : 'GITHUB_AUTHORIZATION_FAILED';
  }
  if (types.includes('FORBIDDEN') || types.includes('UNAUTHORIZED')) return 'GITHUB_AUTHORIZATION_FAILED';
  if (types.includes('UNPROCESSABLE') || types.includes('GRAPHQL_VALIDATION_FAILED') || entries.some((entry) =>
    Array.isArray(objectValue(entry?.extensions)?.problems))) return 'GITHUB_GRAPHQL_VALIDATION_FAILED';
  return 'GITHUB_GRAPHQL_ERROR';
}

function graphQLExitErrorCode(stdout: string): string | undefined {
  if (!stdout) return undefined;
  try {
    return graphQLErrorCode(objectValue(JSON.parse(stdout))?.errors);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return undefined;
  }
}

export const requestGitHub: GitHubRequest = async (args) => {
  try {
    const result = await executeFile('gh', args, { timeout: API_TIMEOUT_MS, maxBuffer: API_MAX_BUFFER });
    return JSON.parse(result.stdout) as unknown;
  } catch (error) {
    const details = error && typeof error === 'object' ? error as Record<string, unknown> : {};
    const stderr = typeof details.stderr === 'string' ? details.stderr : '';
    const stdout = typeof details.stdout === 'string' ? details.stdout : '';
    const diagnostics = `${stderr}\n${stdout}`;
    const status = stderr.match(/HTTP(?:\/\S+)?\s+(\d{3})\b/)?.[1];
    const message = diagnostics.toLowerCase();
    const systemCode = typeof details.code === 'string' ? details.code : '';
    const outputLimit = systemCode === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
    const networkFailure = !outputLimit && (NETWORK_ERROR_CODES.has(systemCode) || details.killed === true || GH_TRANSPORT_ERROR.test(stderr));
    const code = status === '404' ? 'GITHUB_NOT_FOUND'
      : status === '429' || (status === '403' && /rate limit|secondary rate|abuse detection/.test(message)) ? 'GITHUB_RATE_LIMITED'
      : status?.startsWith('5') ? 'GITHUB_SERVER_ERROR'
      : status === '401' || status === '403' ? 'GITHUB_AUTHORIZATION_FAILED'
      : networkFailure ? 'GITHUB_NETWORK_ERROR'
      : (!outputLimit && args.includes('graphql') ? graphQLExitErrorCode(stdout) : undefined) ?? 'GITHUB_REQUEST_FAILED';
    throw new WorkbenchError(code, 'GitHub request failed; check authentication, network and rate limits.');
  }
};

function readConnection<T>(value: unknown, parse: (item: unknown) => T, field: 'nodes' | 'edges' = 'nodes'): Page<T> {
  const connection = record(value);
  const pageInfo = record(connection.pageInfo);
  const hasNextPage = boolean(pageInfo.hasNextPage);
  return { items: array(connection[field]).map(parse), nextCursor: hasNextPage ? string(pageInfo.endCursor) : null };
}

function parseStar(value: unknown): RepositorySource {
  const edge = record(value);
  const node = record(edge.node);
  return {
    id: string(node.id), nameWithOwner: string(node.nameWithOwner), url: string(node.url),
    description: node.description === null ? '' : string(node.description),
    topics: array(record(node.repositoryTopics).nodes).map((item) => string(record(record(item).topic).name)),
    language: node.primaryLanguage === null ? '' : string(record(node.primaryLanguage).name),
    isPrivate: boolean(node.isPrivate), isArchived: boolean(node.isArchived),
    pushedAt: node.pushedAt === null ? null : string(node.pushedAt),
    updatedAt: string(node.updatedAt), starredAt: string(edge.starredAt),
  };
}

class GhReader implements GitHubReader {
  constructor(private readonly request: GitHubRequest) {}
  private async graphql(query: string, variables: Record<string, string | null> = {}): Promise<Record<string, unknown>> {
    const fields = Object.entries(variables).flatMap(([key, value]) => value === null ? [] : ['-f', `${key}=${value}`]);
    const response = record(await this.request(['api', '--hostname', 'github.com', 'graphql', '-f', `query=${query}`, ...fields]));
    const code = graphQLErrorCode(response.errors);
    if (code) throw new WorkbenchError(code, 'GitHub could not complete the query.');
    return record(response.data);
  }
  async getAccount(): Promise<Account> {
    const viewer = record((await this.graphql('query { viewer { id login } }')).viewer);
    return { id: string(viewer.id), login: string(viewer.login) };
  }
  async getStars(cursor: string | null): Promise<Page<RepositorySource>> {
    const data = await this.graphql(`query($cursor:String) { viewer { starredRepositories(first:100,after:$cursor,orderBy:{field:STARRED_AT,direction:DESC}) {
      edges { starredAt node { id nameWithOwner url description isPrivate isArchived pushedAt updatedAt primaryLanguage { name } repositoryTopics(first:100) { nodes { topic { name } } } } }
      pageInfo { hasNextPage endCursor }
    } } }`, { cursor });
    return readConnection(record(data.viewer).starredRepositories, parseStar, 'edges');
  }
  async getLists(cursor: string | null): Promise<Page<Omit<GitHubList, 'rule'>>> {
    const data = await this.graphql(`query($cursor:String) { viewer { lists(first:100,after:$cursor) {
      nodes { id name description isPrivate } pageInfo { hasNextPage endCursor }
    } } }`, { cursor });
    return readConnection(record(data.viewer).lists, (value) => {
      const node = record(value);
      return { id: string(node.id), name: string(node.name), description: node.description === null ? '' : string(node.description), isPrivate: boolean(node.isPrivate) };
    });
  }
  async getListItems(id: string, cursor: string | null): Promise<Page<string>> {
    const data = await this.graphql(`query($id:ID!,$cursor:String) { node(id:$id) { ... on UserList {
      items(first:100,after:$cursor) { nodes { ... on Repository { id } } pageInfo { hasNextPage endCursor } }
    } } }`, { id, cursor });
    return readConnection(record(data.node).items, (value) => string(record(value).id));
  }
  async getReadme(nameWithOwner: string): Promise<{ text: string; status: 'available' | 'missing' }> {
    const parts = nameWithOwner.split('/');
    if (parts.length !== 2) throw new WorkbenchError('INVALID_REPOSITORY', 'Invalid repository name.');
    try {
      const response = record(await this.request(['api', '--hostname', 'github.com', '--method', 'GET', `repos/${parts.map(encodeURIComponent).join('/')}/readme`]));
      if (response.encoding !== 'base64') throw new WorkbenchError('README_UNAVAILABLE', 'README cannot be decoded.');
      return { text: Buffer.from(string(response.content), 'base64').toString('utf8'), status: 'available' };
    } catch (error) {
      if (error instanceof WorkbenchError && error.code === 'GITHUB_NOT_FOUND') return { text: '', status: 'missing' };
      throw error;
    }
  }
  async getStarState(id: string): Promise<boolean | null> {
    const data = await this.graphql('query($id:ID!){ node(id:$id) { ... on Repository { viewerHasStarred } } }', { id });
    return data.node === null ? null : boolean(record(data.node).viewerHasStarred);
  }
}

export const createGitHubReader = (request: GitHubRequest = requestGitHub): GitHubReader => new GhReader(request);
