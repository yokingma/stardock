import { batchAfterListIds } from './batch-plan-merges.js';
import { deletionPreviewReady } from './batch-plan-authorization.js';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAgentLists, getScopedRepository } from './agent.js';
import type { Store } from './store.js';
import type { BatchPlan } from './batch-plan-types.js';
import { WorkbenchError } from './types.js';
export function checkBatchScope(plan: BatchPlan, input: Record<string, unknown>): void {
  if (
    (plan.includePrivate && input.includePrivate !== true) ||
    (plan.includeNotes && input.includeNotes !== true)
  )
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Explicit current-task scope is required.');
}
function visibleBatchListIds(store: Store, plan: BatchPlan, input: Record<string, unknown>): Set<string> {
  const localIds = new Set(store.getLists().map((list) => list.id));
  const recoverable = plan.merges.filter(
    (merge) =>
      merge.status === 'applied' ||
      (merge.deleteOld &&
        !localIds.has(merge.listId) &&
        ['running', 'unknown'].includes(merge.status) &&
        plan.recovery?.version === plan.version &&
        plan.recovery.actionIds.includes(merge.actionId)),
  );
  return new Set([
    ...getAgentLists(store, input).map((list) => list.id),
    ...recoverable.map((merge) => merge.listId),
  ]);
}
export function isBatchReadable(store: Store, plan: BatchPlan, input: Record<string, unknown>): boolean {
  try {
    checkBatchScope(plan, input);
  } catch {
    return false;
  }
  const allowed = visibleBatchListIds(store, plan, input);
  return (
    plan.repositoryIds.every((id) => {
      const repository = store.getRepository(id);
      return repository && getScopedRepository(store, repository, input);
    }) &&
    plan.categories.every((category) => {
      const id = category.listId ?? category.createdListId;
      return !id || allowed.has(id);
    }) &&
    plan.listSnapshot.every((list) => allowed.has(list.id))
  );
}
export function presentBatchPlan(store: Store, plan: BatchPlan) {
  if (!isBatchReadable(store, plan, { includePrivate: plan.includePrivate, includeNotes: plan.includeNotes }))
    throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan material is no longer available in this scope.');
  const allowed = visibleBatchListIds(store, plan, plan as unknown as Record<string, unknown>);
  const merges = plan.merges.map(({ memberIds: _members, currentMemberIds: _currentMembers, before: _before, ...merge }) => ({
    ...merge,
    name: _before.name,
    memberCount: merge.coverageComplete && merge.scopeComplete ? (_currentMembers ?? _members).length : undefined,
    knownMemberCount: merge.coverageComplete && merge.scopeComplete ? undefined : _members.filter((id) => plan.repositoryIds.includes(id)).length,
  }));
  const {
    recovery: _recovery,
    confirmedVersion: _confirmedVersion,
    authorizedActionIds: _authorizedActionIds,
    merges: _merges,
    accountId: _account,
    confirmationToken: _token,
    listSnapshot: _snapshot,
    ...visible
  } = plan;
  const progress = {
    total: plan.repositoryIds.length,
    processed: plan.items.length,
    remaining: plan.repositoryIds.length - plan.items.length,
  };
  const listNames = new Map([...plan.listSnapshot, ...store.getLists()].map((list) => [list.id, list.name]));
  const items = plan.items.map(({ contextId: _context, sourceVersion: _source, classificationVersion: _classification, ...item }) => ({
    ...item,
    nameWithOwner: store.requireRepository(item.repositoryId).nameWithOwner,
    beforeLists: item.beforeListIds.filter((id) => allowed.has(id)).map((id) => ({
      id,
      name: listNames.get(id) ?? id,
    })),
    beforeListIds: item.beforeListIds.filter((id) => allowed.has(id)),
    afterListIds: batchAfterListIds(plan, plan.items.find((original) => original.id === item.id)!).filter(
      (id) => allowed.has(id),
    ),
    membershipOutcome: item.uncertain
      ? 'undecided' as const
      : batchAfterListIds(plan, plan.items.find((original) => original.id === item.id)!).length === 0
        ? 'unclassified' as const
        : 'classified' as const,
  }));
  const categories = plan.categories.map((category) => ({
    ...category,
    count: items.filter(
      (item) => !item.excluded && !item.uncertain && item.afterCategoryKeys.includes(category.key),
    ).length,
  }));
  return {
    ...visible,
    merges,
    categories,
    items,
    nativeReceipts: (plan.nativeReceipts ?? []).map(({ accountId: _accountId, remoteId: _remoteId, ...receipt }) => receipt),
    progress,
    generationComplete: progress.remaining === 0,
    taskSummary: {
      createCategoryCount: categories.filter((category) => !category.listId).length,
      membershipCount: items.filter((item) => !item.uncertain && !item.excluded).length,
      addedMembershipCount: items.filter((item) => !item.uncertain && !item.excluded).reduce((count, item) =>
        count + item.afterCategoryKeys.filter((key) => {
          const category = categories.find((candidate) => candidate.key === key)!;
          return !category.listId || !item.beforeListIds.includes(category.listId);
        }).length, 0),
      removedMembershipCount: items.filter((item) => !item.uncertain && !item.excluded).reduce((count, item) =>
        count + item.beforeListIds.filter((id) => !item.afterListIds.includes(id)).length, 0),
      deleteCategories: merges.filter((merge) => merge.deleteOld).map((merge) => ({ id: merge.listId, name: merge.name })),
    },
    authorization: {
      actionIds: plan.authorizedActionIds ?? [],
      pendingActionIds: batchActions(plan).filter((action) =>
        plan.authorizedActionIds?.includes(action.id) && action.status !== 'applied').map((action) => action.id),
      unconfirmedActionIds: batchActions(plan).filter((action) =>
        !plan.authorizedActionIds?.includes(action.id) && action.status !== 'applied').map((action) => action.id),
      blockedActionIds: plan.merges.filter((merge) => merge.deleteOld && merge.status !== 'applied' &&
        !deletionPreviewReady(plan, merge)).map((merge) => merge.actionId),
      canResume: Boolean(plan.recovery?.actionIds.length),
    },
    needsReview: items.filter((item) => item.uncertain || item.excluded),
  };
}
export function saveBatchPlan(store: Store, plan: BatchPlan, directory: string): BatchPlan {
  const folder = join(directory, 'plans');
  const next: BatchPlan = {
    ...plan,
    reportError: undefined,
    reportPath: join(folder, `${plan.id}-v${plan.version}.md`),
    updatedAt: new Date().toISOString(),
  };
  store.saveBatchPlan(next);
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const visible = presentBatchPlan(store, next);
    const lines = [
      `# Classification plan ${next.id}`,
      `Version: ${next.version}`,
      `Stage: ${next.stage}`,
      `Progress: ${visible.progress.processed}/${visible.progress.total}`,
      `Status: ${next.status}`,
      `Authorized unfinished actions: ${visible.authorization.pendingActionIds.length}`,
      `Unconfirmed actions: ${visible.authorization.unconfirmedActionIds.length}`,
      `Authorized action IDs: ${visible.authorization.actionIds.join(', ')}`,
      `Unconfirmed action IDs: ${visible.authorization.unconfirmedActionIds.join(', ')}`,
      ...((next.nativeReceipts?.length ?? 0) > 0 ? ['', '## Native execution receipts', ...next.nativeReceipts!.map((receipt) =>
        `- ${receipt.actionId}: ${receipt.kind}; ${receipt.status}; ${receipt.message ?? 'Awaiting remote verification.'}`)] : []),
      '',
      next.reason,
      '',
      '## Category structure',
      ...visible.categories.map(
        (c) =>
          `- ${c.key}: ${c.name}; ${c.boundary}; ${c.listId ? 'reuse' : 'create'}; count ${c.count}; status ${c.status}`,
      ),
      '',
      '## Project differences',
    ];
    lines.push(
      '',
      '## Category merges',
      ...visible.merges.map(
        (m) =>
        `- ${m.listId} -> ${m.targetCategoryKey ?? 'per-project decision'}; Delete old category: ${m.deleteOld}; status ${m.status}; ${m.blockReason ?? m.message ?? ''}`,
      ),
    );
    for (const item of visible.items) {
      const original = next.items.find((i) => i.id === item.id)!;
      const actual = batchAfterListIds(next, original);
      const after = item.afterCategoryKeys;
      const before = item.beforeListIds;
      const targets = after.map((key) => visible.categories.find((c) => c.key === key)!);
      const kept = before.filter((id) => actual.includes(id));
      const removed = before.filter((id) => !actual.includes(id));
      const added = targets.filter((c) => !c.listId || !before.includes(c.listId)).map((c) => c.key);
      lines.push(
        `### ${item.repositoryId}`,
        `Action: ${item.id}`,
        `Before: ${before.join(', ')}`,
        `After categories: ${after.join(', ')}`,
        `Added categories: ${added.join(', ')}`,
        `Removed memberships: ${removed.join(', ')}`,
        `Preserved memberships: ${kept.join(', ')}`,
        `Status: ${item.status}; uncertain ${item.uncertain}; excluded ${item.excluded}`,
        `Reason: ${item.reason}`,
        '',
      );
    }
    writeFileSync(`${next.reportPath}.tmp`, lines.join('\n') + '\n', { mode: 0o600 });
    renameSync(`${next.reportPath}.tmp`, next.reportPath);
    return next;
  } catch {
    const failed = {
      ...next,
      reportError: 'Cannot rebuild the local plan report; saved action results remain authoritative.',
    };
    store.saveBatchPlan(failed);
    return failed;
  }
}

function batchActions(plan: BatchPlan) {
  return [
    ...plan.categories.filter((c) => !c.listId).map((c) => ({ id: c.actionId, status: c.status })),
    ...plan.items.filter((i) => !i.uncertain && !i.excluded).map((i) => ({ id: i.id, status: i.status })),
    ...plan.merges.filter((m) => m.deleteOld && (deletionPreviewReady(plan, m) || plan.authorizedActionIds?.includes(m.actionId))).map((m) => ({ id: m.actionId, status: m.status })),
  ];
}
