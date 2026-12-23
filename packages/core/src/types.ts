import type { PlanRecovery } from './plan-recovery.js';
export type AccessStatus = 'accessible' | 'unknown';
export type ReadmeStatus = 'pending' | 'available' | 'missing' | 'error';

export interface Account { id: string; login: string }
export interface RepositorySource {
  id: string;
  nameWithOwner: string;
  url: string;
  description: string;
  topics: string[];
  language: string;
  isPrivate: boolean;
  isArchived: boolean;
  pushedAt: string | null;
  updatedAt: string;
  starredAt: string;
}
export interface PersonalMaterial { note: string; tags: string[] }
export interface Enrichment {
  summary: string;
  sources: string[];
  sourceVersion: string;
  containsPrivate: boolean;
  containsNotes?: boolean;
  materialVersion?: string;
}

export interface AgentContextReceipt {
  id: string; repositoryId: string; sourceVersion: string; materialVersion: string; classificationVersion: string;
  includePrivate: boolean; includeNotes: boolean; containsPrivate: boolean; containsNotes: boolean;
}
export interface Repository extends RepositorySource {
  isStarred: boolean;
  accessStatus: AccessStatus;
  readme: string;
  readmeStatus: ReadmeStatus;
  readmeContainsPrivate: boolean;
  sourceVersion: string;
  personal: PersonalMaterial;
  enrichment: Enrichment | null;
  listIds: string[];
}
export interface GitHubList {
  id: string; name: string; description: string; isPrivate: boolean; rule: string;
  rulePublic?: boolean;
}

export type SuggestionChange =
  | { type: 'classification'; beforeListIds: string[]; afterListIds: string[]; uncertain: boolean }
  | { type: 'tags'; beforeTags: string[]; afterTags: string[] }
  | { type: 'cleanup' }
  | { type: 'new-list'; name: string; description: string; isPrivate: boolean }
  | { type: 'rule'; listId: string; beforeRule: string; afterRule: string };
export interface Suggestion {
  id: string; repositoryId: string; sourceVersion: string; reason: string; sources: string[];
  containsPrivate: boolean; containsNotes: boolean; createdAt: string; change: SuggestionChange;
}
export type SyncRetryStage = 'account' | 'stars' | 'lists' | 'list-memberships' | 'star-verification' | 'readme';
export interface ReadmeProgress { total: number; completed: number; failed: number; pending: number }
export interface SyncStatus {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  state: 'running' | 'complete' | 'failed' | 'interrupted';
  updatedAt: string;
  retryStatus: { stage: SyncRetryStage; attempt: number; nextAttemptAt: string } | null;
  readmeState: 'pending' | 'complete' | 'partial';
  readmeProgress: ReadmeProgress;
  starsComplete: boolean;
  listsComplete: boolean;
  checkpoints: Record<string, { cursor: string | null; pages: number; count: number }>;
  error: string | null;
}

export type PlanActionStatus = 'pending' | 'running' | 'applied' | 'conflict' | 'failed' | 'unknown';
export interface MembershipPlanAction {
  id: string;
  repositoryId: string;
  beforeListIds: string[];
  afterListIds: string[];
  reason: string;
  status: PlanActionStatus;
  message?: string;
}
export interface MembershipPlan {
  id: string;
  version: number;
  repositoryId: string;
  sourceVersion: string;
  contextId: string;
  accountId: string;
  listSnapshot: GitHubList[];
  reason: string;
  includePrivate: boolean;
  includeNotes: boolean;
  actions: MembershipPlanAction[];
  status: 'draft' | 'confirmed' | 'running' | 'complete' | 'partial';
  recovery?: PlanRecovery; selectedActionIds: string[];
  confirmationToken: string | null;
  createdAt: string;
  updatedAt: string;
}

export class WorkbenchError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = 'WorkbenchError'; }
}
