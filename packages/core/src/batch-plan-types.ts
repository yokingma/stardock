import type { PlanRecovery } from './plan-recovery.js';
import type { GitHubList, PlanActionStatus } from './types.js';
export interface BatchCategory {
  key: string;
  listId?: string;
  name: string;
  description: string;
  isPrivate: boolean;
  boundary: string;
  actionId: string;
  status: PlanActionStatus;
  createdListId?: string;
  message?: string;
}
export interface BatchItem {
  id: string;
  repositoryId: string;
  contextId: string;
  sourceVersion: string;
  classificationVersion: string;
  beforeListIds: string[];
  removeListIds?: string[];
  afterCategoryKeys: string[];
  reason: string;
  uncertain: boolean;
  excluded: boolean;
  status: PlanActionStatus;
  message?: string;
}
export interface BatchMerge {
  listId: string;
  targetCategoryKey?: string;
  deleteOld: boolean;
  before: GitHubList;
  memberIds: string[];
  currentMemberIds?: string[];
  coverageComplete: boolean;
  scopeComplete: boolean;
  memberSnapshotAt?: string;
  blockReason?: string;
  actionId: string;
  status: PlanActionStatus;
  message?: string;
}
export interface NativeBatchReceipt {
  receiptId: string;
  planVersion: number;
  actionId: string;
  accountId: string;
  remoteId: string;
  kind: 'create-category' | 'membership' | 'delete-category';
  status: 'recorded' | 'reconciled';
  recordedAt: string;
  checkedAt?: string;
  verifiedAt?: string;
  message?: string;
}
export interface BatchPlan {
  id: string;
  kind: 'batch';
  version: number;
  accountId: string;
  reason: string;
  includePrivate: boolean;
  includeNotes: boolean;
  repositoryIds: string[];
  categories: BatchCategory[];
  listSnapshot: GitHubList[];
  merges: BatchMerge[];
  items: BatchItem[];
  nativeReceipts?: NativeBatchReceipt[];
  stage: 'structure' | 'allocation';
  status: 'draft' | 'confirmed' | 'running' | 'complete' | 'partial';
  confirmedVersion?: number;
  authorizedActionIds?: string[];
  recovery?: PlanRecovery;
  selectedActionIds: string[];
  confirmationToken: string | null;
  reportPath: string;
  reportError?: string;
  createdAt: string;
  updatedAt: string;
}
