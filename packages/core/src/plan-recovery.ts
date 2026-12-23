import { getAgentLists, verifyClassificationReceipt } from './material-context.js';
import type { Store } from './store.js';
import { WorkbenchError, type GitHubList } from './types.js';
import type { ManagementRemote } from './management.js';
export interface RecoveryMaterial {
  repositoryId: string;
  contextId: string;
  beforeListIds: string[];
  lists: GitHubList[];
}
export interface PlanRecovery {
  version: number;
  actionIds: string[];
  materials: RecoveryMaterial[];
  lists: GitHubList[];
  scope: { includePrivate: boolean; includeNotes: boolean };
}
export function captureRecovery(
  store: Store,
  version: number,
  actionIds: string[],
  contexts: { repositoryId: string; contextId: string; beforeListIds: string[] }[],
  scope: { includePrivate: boolean; includeNotes: boolean },
): PlanRecovery {
  return {
    version,
    scope,
    actionIds: [...actionIds],
    lists: getAgentLists(store, scope),
    materials: contexts.map((item) => {
      const receipt = store.getAgentContext(item.contextId);
      if (!receipt) throw new WorkbenchError('INVALID_CONTEXT', 'Read material first.');
      return { ...item, lists: getAgentLists(store, receipt) };
    }),
  };
}
export function requireRecovery(
  plan: { version: number; selectedActionIds: string[]; recovery?: PlanRecovery },
  input: Record<string, unknown>,
): PlanRecovery {
  const recovery = plan.recovery;
  if (
    !recovery ||
    input.version !== plan.version ||
    recovery.version !== plan.version ||
    !recovery.actionIds.length ||
    JSON.stringify([...recovery.actionIds].sort()) !== JSON.stringify([...plan.selectedActionIds].sort())
  )
    throw new WorkbenchError(
      'INVALID_CONFIRMATION',
      'Persistent authorization is missing or changed; review and confirm again.',
    );
  return recovery;
}
export function verifyRecoveryMaterial(store: Store, recovery: PlanRecovery): void {
  for (const item of recovery.materials) {
    const receipt = store.getAgentContext(item.contextId);
    const repository = store.requireRepository(item.repositoryId);
    if (!receipt) throw new WorkbenchError('STALE_MATERIAL', 'Source or personal material changed; review again.');
    verifyClassificationReceipt(store, receipt, repository, item.lists);
  }
}
export async function verifyRecoveryAccount(
  store: Store,
  remote: ManagementRemote,
  accountId: string,
): Promise<void> {
  if (store.getAccount()?.id !== accountId || (await remote.getAccount()).id !== accountId)
    throw new WorkbenchError('ACCOUNT_MISMATCH', 'GitHub account changed; review again.');
}
export const sameRecoveryIds = (a: string[], b: string[]) =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
export const sameRecoveryList = (
  current: Pick<GitHubList, 'name' | 'description' | 'isPrivate'> | undefined,
  expected: Pick<GitHubList, 'name' | 'description' | 'isPrivate'>,
) =>
  Boolean(
    current &&
      current.name === expected.name &&
      current.description === expected.description &&
      current.isPrivate === expected.isPrivate,
  );
export async function verifyRecoveryLists(
  remote: ManagementRemote,
  recovery: PlanRecovery,
  changedIds: string[] = [],
  store?: Store,
): Promise<void> {
  const lists = await remote.getLists();
  const localLists = store ? getAgentLists(store, recovery.scope) : undefined;
  for (const before of recovery.lists) {
    const changed = changedIds.includes(before.id);
    const current = lists.find((list) => list.id === before.id);
    const local = localLists?.find((list) => list.id === before.id);
    const attributesChanged = !changed && !sameRecoveryList(current, before);
    const rulesChanged =
      localLists &&
      (!local
        ? !(changed && !current)
        : local.rule !== before.rule || Boolean(local.rulePublic) !== Boolean(before.rulePublic));
    if (attributesChanged || rulesChanged)
      throw new WorkbenchError('CONFLICT', 'Category material changed; review again.');
  }
}
