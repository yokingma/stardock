import { writeRequest } from './api.js';
import type { SyncStatus } from '@gh-stars/core';

export function refreshProjectMaterials(session: string, repositoryId?: string): Promise<SyncStatus> {
  return writeRequest<SyncStatus>('/api/materials/refresh', session, repositoryId ? { repositoryId } : {});
}
