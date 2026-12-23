import { regenerateMaterials, WorkbenchError, type Account, type GitHubList, type ReadmeStatus, type RepositorySource, type Store, type SyncRetryStage, type SyncStatus } from '@gh-stars/core';
import { MaterialRefreshTask } from './material-refresh-task.js';

export interface Page<T> { items: T[]; nextCursor: string | null }
export interface GitHubReader {
  getAccount(): Promise<Account>;
  getStars(cursor: string | null): Promise<Page<RepositorySource>>;
  getLists(cursor: string | null): Promise<Page<Omit<GitHubList, 'rule'>>>;
  getListItems(id: string, cursor: string | null): Promise<Page<string>>;
  getReadme(nameWithOwner: string): Promise<{ text: string; status: ReadmeStatus }>;
  getStarState(id: string): Promise<boolean | null>;
}
const README_CONCURRENCY = 4;
const RETRY_DELAYS_MS = [1_000, 3_000] as const;
const RETRYABLE_GITHUB_ERRORS = new Set(['GITHUB_RATE_LIMITED', 'GITHUB_SERVER_ERROR', 'GITHUB_NETWORK_ERROR']);
const readmeTasks = new WeakMap<Store, ReadmeTask>();
type RetryStatus = NonNullable<SyncStatus['retryStatus']>;
const retryWaits = new WeakMap<Store, { run: number; requests: Map<symbol, RetryStatus> }>();

function updateRetryWait(store: Store, run: number, request: symbol, status: RetryStatus | null): void {
  if (store.getSyncStatus()?.id !== run) return;
  const previous = retryWaits.get(store);
  if (!status && previous?.run !== run) return;
  const waits = previous?.run === run ? previous : { run, requests: new Map<symbol, RetryStatus>() };
  if (status) waits.requests.set(request, status);
  else waits.requests.delete(request);
  const next = [...waits.requests.values()].sort((left, right) => left.nextAttemptAt.localeCompare(right.nextAttemptAt))[0] ?? null;
  store.updateSync(run, { retryStatus: next });
  if (waits.requests.size) retryWaits.set(store, waits);
  else retryWaits.delete(store);
}

function isRetryable(error: unknown): boolean {
  return error instanceof WorkbenchError && RETRYABLE_GITHUB_ERRORS.has(error.code);
}

async function retryGitHubRequest<T>(store: Store, run: number, stage: SyncRetryStage, request: () => Promise<T>): Promise<T> {
  let retries = 0;
  const requestId = Symbol();
  try {
    while (true) {
      if (store.getSyncStatus()?.id !== run) throw new WorkbenchError('STALE_SYNC_RUN', 'A newer synchronization replaced this materials task.');
      try {
        return await request();
      } catch (error) {
        if (store.getSyncStatus()?.id !== run) throw new WorkbenchError('STALE_SYNC_RUN', 'A newer synchronization replaced this materials task.');
        const delay = RETRY_DELAYS_MS[retries];
        if (!isRetryable(error) || delay === undefined) throw error;
        updateRetryWait(store, run, requestId, { stage, attempt: retries + 2, nextAttemptAt: new Date(Date.now() + delay).toISOString() });
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
        retries += 1;
      }
    }
  } finally {
    updateRetryWait(store, run, requestId, null);
  }
}

async function readPages<T>(store: Store, run: number, key: string, fetch: (cursor: string | null) => Promise<Page<T>>, save: (items: T[]) => void): Promise<T[]> {
  const readNext = async (cursor: string | null, pages: number, accumulated: T[], visited: string[]): Promise<T[]> => {
    const stage: SyncRetryStage = key === 'stars' ? 'stars' : key === 'lists' ? 'lists' : 'list-memberships';
    const page = await retryGitHubRequest(store, run, stage, () => fetch(cursor));
    save(page.items);
    const items = [...accumulated, ...page.items];
    store.setCheckpoint(run, key, { cursor: page.nextCursor, pages: pages + 1, count: items.length });
    if (page.nextCursor === null) return items;
    if (visited.includes(page.nextCursor)) throw new Error('GitHub pagination cursor repeated.');
    return readNext(page.nextCursor, pages + 1, items, [...visited, page.nextCursor]);
  };
  return readNext(null, 0, [], []);
}

interface ReadmeTask { controller: MaterialRefreshTask; task: Promise<void> }
interface ReadmeSyncResult { failed: number }

function updateReadmeState(store: Store, run: number, readmeState: 'partial' | 'complete'): void {
  try { store.updateSync(run, { readmeState }); } catch { /* The local backend may have stopped while enrichment was finishing. */ }
}

async function synchronizeReadmes(store: Store, reader: GitHubReader, task: ReadmeTask): Promise<ReadmeSyncResult> {
  let failed = 0;
  const worker = async () => {
    while (store.getSyncStatus()?.id === task.controller.run) {
      const id = task.controller.next();
      if (!id) return;
      const repository = store.requireRepository(id);
      const sourceVersion = repository.sourceVersion;
      let saved = false;
      try {
        const readme = await retryGitHubRequest(store, task.controller.run, 'readme', () => reader.getReadme(repository.nameWithOwner));
        saved = store.saveReadmeIfCurrent(id, sourceVersion, task.controller.run, readme.text, readme.status);
      } catch {
        saved = store.saveReadmeIfCurrent(id, sourceVersion, task.controller.run, '', 'error');
      }
      const current = store.getRepository(id);
      const succeeded = saved && current?.readmeStatus !== 'error';
      if (!succeeded) failed += 1;
      updateReadmeProgress(store, task.controller.run, succeeded);
    }
  };
  await Promise.all(Array.from({ length: README_CONCURRENCY }, () => worker()));
  return { failed };
}

function updateReadmeProgress(store: Store, run: number, succeeded: boolean): void {
  const status = store.getSyncStatus(run);
  if (!status || store.getSyncStatus()?.id !== run) return;
  const pending = Math.max(0, status.readmeProgress.pending - 1);
  const readmeProgress = {
    ...status.readmeProgress,
    completed: status.readmeProgress.completed + Number(succeeded),
    failed: status.readmeProgress.failed + Number(!succeeded),
    pending,
  };
  store.updateSync(run, {
    readmeProgress,
    readmeState: pending ? 'pending' : readmeProgress.failed ? 'partial' : 'complete',
  });
}

function launchReadmeSync(store: Store, reader: GitHubReader, run: number, ids: string[], materialDirectory: string, force = false): void {
  const existing = readmeTasks.get(store);
  if (existing?.controller.run === run) {
    const newIds = existing.controller.add(ids);
    if (newIds.length) {
      if (force) for (const id of newIds) store.saveReadme(id, '', 'pending');
      const status = store.getSyncStatus(run);
      if (status) store.updateSync(run, {
        readmeState: 'pending',
        readmeProgress: {
          ...status.readmeProgress,
          total: status.readmeProgress.total + newIds.length,
          pending: status.readmeProgress.pending + newIds.length,
        },
      });
    }
    return;
  }
  const selected = ids.filter((id) => {
    const repository = store.getRepository(id);
    if (!repository?.isStarred || repository.accessStatus !== 'accessible') return false;
    return force || repository.readmeStatus !== 'available';
  });
  if (force) for (const id of selected) store.saveReadme(id, '', 'pending');
  store.updateSync(run, {
    readmeState: selected.length ? 'pending' : 'complete',
    readmeProgress: { total: selected.length, completed: 0, failed: 0, pending: selected.length },
  });
  const taskState: ReadmeTask = { controller: new MaterialRefreshTask(run, selected), task: Promise.resolve() };
  taskState.task = Promise.resolve().then(async () => {
    if (store.getSyncStatus()?.id !== run) return;
    if (taskState.controller.size === 0) {
      updateReadmeState(store, run, 'complete');
      return;
    }
    const { failed } = await synchronizeReadmes(store, reader, taskState);
    if (store.getSyncStatus()?.id !== run) return;
    store.updateSync(run, { retryStatus: null });
    const readmeExport = regenerateMaterials(store, materialDirectory);
    updateReadmeState(store, run, failed ? 'partial' : 'complete');
    if (readmeExport.error) store.setSetting('exportError', readmeExport.error);
  }).catch(() => {
    updateReadmeState(store, run, 'partial');
  });
  readmeTasks.set(store, taskState);
  void taskState.task.then(() => {
    if (readmeTasks.get(store) === taskState) readmeTasks.delete(store);
  });
}

export function refreshReadmes(store: Store, reader: GitHubReader, materialDirectory: string, repositoryIds?: string[]): SyncStatus {
  const status = store.getSyncStatus();
  if (!status || status.state !== 'complete') throw new WorkbenchError('SYNC_REQUIRED', 'Complete a GitHub snapshot before refreshing project materials.');
  const eligible = (id: string) => {
    const repository = store.getRepository(id);
    return repository?.isStarred && repository.accessStatus === 'accessible';
  };
  const ids = repositoryIds
    ? repositoryIds.filter((id) => {
      if (!eligible(id)) throw new WorkbenchError('NOT_FOUND', 'Project is not available for local materials refresh.');
      return true;
    })
    : store.getRepositories().filter((repository) => repository.isStarred && repository.accessStatus === 'accessible'
      && ['pending', 'missing', 'error'].includes(repository.readmeStatus)).map(({ id }) => id);
  if (!ids.length) return status;
  const runningTask = readmeTasks.get(store)?.controller.run === status.id;
  if (!runningTask) {
    store.updateSync(status.id, {
      readmeState: 'pending',
      readmeProgress: { total: ids.length, completed: 0, failed: 0, pending: ids.length },
    });
  }
  launchReadmeSync(store, reader, status.id, ids, materialDirectory, Boolean(repositoryIds));
  const latest = store.getSyncStatus(status.id);
  if (!latest) throw new WorkbenchError('NOT_FOUND', 'Synchronization status is not available.');
  return latest;
}

async function synchronizeStars(store: Store, reader: GitHubReader, run: number): Promise<string[]> {
  const previousById = new Map(store.getRepositories().map((repository) => [repository.id, repository]));
  const stars = await readPages(store, run, 'stars', (cursor) => reader.getStars(cursor), (items) => {
    store.transaction(() => {
      for (const item of items) store.saveRepository(item, run);
    });
  });
  for (const id of store.completeStars(run)) {
    const starred = await retryGitHubRequest(store, run, 'star-verification', () => reader.getStarState(id));
    if (starred === false) store.setStarState(id, false);
  }
  return stars.filter((item) => {
    const old = previousById.get(item.id);
    return !old || old.updatedAt !== item.updatedAt || old.isPrivate !== item.isPrivate || old.readmeContainsPrivate || ['error', 'pending', 'missing'].includes(store.requireRepository(item.id).readmeStatus);
  }).map((item) => item.id);
}

async function synchronizeLists(store: Store, reader: GitHubReader, run: number): Promise<void> {
  const lists = await readPages(store, run, 'lists', (cursor) => reader.getLists(cursor), () => undefined);
  store.saveLists(lists);
  for (const list of lists) {
    const ids = await readPages(store, run, `list:${list.id}`, (cursor) => reader.getListItems(list.id, cursor), () => undefined);
    store.saveMemberships(list.id, ids);
  }
  store.updateSync(run, { listsComplete: true });
}

export async function synchronize(store: Store, reader: GitHubReader, materialDirectory: string): Promise<SyncStatus> {
  const run = store.beginSync();
  const revoked = regenerateMaterials(store, materialDirectory);
  if (revoked.error) {
    store.updateSync(run, { state: 'failed', readmeState: 'complete', finishedAt: new Date().toISOString(), error: revoked.error });
    return store.getSyncStatus(run) as SyncStatus;
  }
  try {
    const account = await retryGitHubRequest(store, run, 'account', () => reader.getAccount());
    store.bindAccount(account);
    const readmeIds = await synchronizeStars(store, reader, run);
    for (const id of readmeIds) store.saveReadme(id, '', 'pending');
    regenerateMaterials(store, materialDirectory);
    await synchronizeLists(store, reader, run);
    const exported = regenerateMaterials(store, materialDirectory);
    store.updateSync(run, {
      state: exported.error ? 'failed' : 'complete',
      readmeState: readmeIds.length ? 'pending' : 'complete',
      readmeProgress: { total: readmeIds.length, completed: 0, failed: 0, pending: readmeIds.length },
      finishedAt: new Date().toISOString(),
      error: exported.error,
    });
    if (!exported.error && readmeIds.length) {
      launchReadmeSync(store, reader, run, readmeIds, materialDirectory);
    }
  } catch {
    regenerateMaterials(store, materialDirectory);
    store.updateSync(run, { state: 'failed', readmeState: 'complete', retryStatus: null, finishedAt: new Date().toISOString(), error: 'GitHub synchronization did not complete. Cached material is retained; check network, authentication and API rate limits before retrying.' });
  }
  const status = store.getSyncStatus(run);
  if (!status) throw new Error('Sync status could not be read.');
  return status;
}
