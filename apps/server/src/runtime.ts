import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openStore, WorkbenchError, type Store } from '@gh-stars/core';

export interface RuntimeOwner {
  pid: number;
  instanceId: string;
  origin: string;
  project: string;
}
export const PROJECT_ID = 'gh-stars-local-backend-v1';
const RUNTIME_KEY = 'backend-runtime';
function parseOwner(store: Store): RuntimeOwner | null {
  try {
    const raw = store.getSetting(RUNTIME_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    if (
      typeof record.pid !== 'number' ||
      record.pid < 1 ||
      !Number.isInteger(record.pid) ||
      typeof record.instanceId !== 'string' ||
      typeof record.origin !== 'string' ||
      typeof record.project !== 'string'
    )
      return null;
    const url = new URL(record.origin);
    if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:') return null;
    return record as unknown as RuntimeOwner;
  } catch {
    return null;
  }
}
export function readRuntime(directory: string): RuntimeOwner | null {
  if (!existsSync(join(directory, 'stars.sqlite'))) return null;
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    return parseOwner(store);
  } finally {
    store.close();
  }
}
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
export function claimRuntime(directory: string) {
  const instanceId = randomUUID();
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    store.transaction(() => {
      const owner = parseOwner(store);
      if (owner && alive(owner.pid))
        throw new WorkbenchError('RUNTIME_BUSY', 'This data directory already has a running backend.');
      const previousSync = store.getSyncStatus();
      if (previousSync?.state === 'running') {
        store.updateSync(previousSync.id, {
          state: 'interrupted',
          retryStatus: null,
          finishedAt: new Date().toISOString(),
          error: 'The local backend stopped before synchronization finished. Cached material is retained; start a new sync to refresh.',
        });
      }
      if (previousSync?.state === 'complete' && previousSync.readmeState === 'pending') {
        store.updateSync(previousSync.id, { readmeState: 'partial', retryStatus: null });
      }
      store.setSetting(
        RUNTIME_KEY,
        JSON.stringify({ pid: process.pid, instanceId, origin: 'http://127.0.0.1:0', project: PROJECT_ID }),
      );
    });
  } finally {
    store.close();
  }
  const update = (operation: (current: Store, owner: RuntimeOwner) => void) => {
    const current = openStore(join(directory, 'stars.sqlite'));
    try {
      current.transaction(() => {
        const owner = parseOwner(current);
        if (owner?.instanceId === instanceId) operation(current, owner);
      });
    } finally {
      current.close();
    }
  };
  return {
    instanceId,
    publish: (origin: string) =>
      update((current, owner) => current.setSetting(RUNTIME_KEY, JSON.stringify({ ...owner, origin }))),
    release: () => update((current) => current.setSetting(RUNTIME_KEY, '')),
  };
}
