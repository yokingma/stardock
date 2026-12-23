import type { PlanRecovery } from './plan-recovery.js';
import type { GitHubList, PlanActionStatus } from './types.js';

export interface CreateListAssignment {
  id: string;
  repositoryId: string;
  contextId: string;
  beforeListIds: string[];
  reason: string;
  status: PlanActionStatus;
  message?: string;
}
export interface CreateListPlan {
  id: string;
  kind: 'create-list';
  version: number;
  accountId: string;
  list: Omit<GitHubList, 'id' | 'rule'>;
  reason: string;
  visibleListIds: string[];
  includePrivate: boolean;
  includeNotes: boolean;
  createAction: { id: string; status: PlanActionStatus; message?: string; createdListId?: string };
  assignments: CreateListAssignment[];
  status: 'draft' | 'confirmed' | 'running' | 'complete' | 'partial';
  recovery?: PlanRecovery;
  selectedActionIds: string[];
  confirmationToken: string | null;
  createdAt: string;
  updatedAt: string;
}
