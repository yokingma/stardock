import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const SAMPLE_LIMIT = 3;
const CATEGORY_LIMIT = 10;
const PLAN_LIMIT = 20;
const TEXT_LIMIT = 300;
const FINISHED_STATUSES = new Set(['applied']);
const EXCEPTION_STATUSES = new Set(['conflict', 'failed', 'skipped', 'unknown', 'rejected']);
type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const records = (value: unknown): RecordValue[] => Array.isArray(value) ? value.filter(isRecord) : [];
const arrayLength = (value: unknown) => Array.isArray(value) ? value.length : 0;
const unfinished = (value: RecordValue) => !FINISHED_STATUSES.has(String(value.status));
function pick(value: RecordValue, keys: string[]): RecordValue {
  return Object.fromEntries(keys.filter((key) => value[key] !== undefined).map((key) => [key, value[key]]));
}
function sample(value: RecordValue): RecordValue {
  return Object.fromEntries(Object.entries(pick(value, ['id', 'actionId', 'kind', 'repositoryId', 'listId', 'key', 'name', 'memberCount', 'knownMemberCount', 'coverageComplete', 'scopeComplete', 'memberSnapshotAt', 'blockReason', 'status', 'message', 'reason', 'uncertain', 'excluded', 'beforeListIds', 'afterListIds', 'afterCategoryKeys']))
    .map(([key, field]) => [key, typeof field === 'string' ? field.slice(0, TEXT_LIMIT) : Array.isArray(field) ? field.slice(0, CATEGORY_LIMIT) : field]));
}
function counts(values: RecordValue[]): Record<string, number> {
  return values.reduce<Record<string, number>>((result, value) => {
    const status = String(value.status ?? 'pending');
    return { ...result, [status]: (result[status] ?? 0) + 1 };
  }, {});
}
function planActions(plan: RecordValue): RecordValue[] {
  return [...records(plan.actions), ...records(plan.assignments), ...records(plan.items).filter((item) => !item.uncertain && !item.excluded),
    ...records(plan.categories).filter((category) => !category.listId), ...records(plan.merges).filter((merge) => merge.deleteOld),
    ...(isRecord(plan.createAction) ? [plan.createAction] : [])];
}
function summarizePlan(plan: RecordValue, reportPath: string): RecordValue {
  const actions = planActions(plan);
  const cleanupActions = plan.kind === 'empty-list-cleanup' ? records(plan.actions) : [];
  const exceptions = [...actions.filter((action) => EXCEPTION_STATUSES.has(String(action.status)) || Boolean(action.blockReason)),
    ...records(plan.items).filter((item) => item.uncertain || item.excluded)];
  const authorization = isRecord(plan.authorization) ? plan.authorization : undefined;
  const nativeReceipts = records(plan.nativeReceipts);
  return {
    ...pick(plan, ['id', 'kind', 'version', 'status', 'stage', 'progress', 'generationComplete', 'includePrivate', 'includeNotes', 'membershipSnapshotAt', 'createdAt', 'updatedAt', 'reportError', 'taskSummary', 'before', 'after', 'list']),
    categories: records(plan.categories).slice(0, CATEGORY_LIMIT).map((category) => pick(category, ['key', 'name', 'count', 'status'])),
    categoryCount: arrayLength(plan.categories),
    actionCounts: counts(actions),
    ...(nativeReceipts.length ? { nativeReceiptCounts: counts(nativeReceipts), nativeReceiptSamples: nativeReceipts.slice(0, SAMPLE_LIMIT).map((receipt) => sample(receipt)) } : {}),
    selectedActionCount: arrayLength(plan.selectedActionIds),
    ...(authorization ? { authorization: { ...pick(authorization, ['canResume']), actionCount: arrayLength(authorization.actionIds),
      pendingActionCount: arrayLength(authorization.pendingActionIds), unconfirmedActionCount: arrayLength(authorization.unconfirmedActionIds) } } : {}),
    exceptions: { total: exceptions.length, samples: exceptions.slice(0, SAMPLE_LIMIT).map(sample) },
    representativeChanges: actions.slice(0, SAMPLE_LIMIT).map(sample),
    ...(cleanupActions.length ? { emptyListCleanup: {
      selectedCount: cleanupActions.length,
      totalMemberCount: cleanupActions.reduce((total, action) => total + (typeof action.memberCount === 'number' ? action.memberCount : 0), 0),
      lists: cleanupActions.slice(0, CATEGORY_LIMIT).map((action) => pick(action, ['name', 'memberCount', 'status', 'message'])),
      truncated: cleanupActions.length > CATEGORY_LIMIT,
    } } : {}),
    reportPath,
    ...(plan.reportPath ? { planReportPath: plan.reportPath } : {}),
    details: { command: `pnpm --silent cli plan read ${String(plan.id)} --details`, incompleteCommand: `pnpm --silent cli plan read ${String(plan.id)} --details --incomplete`,
      ...(plan.includePrivate || plan.includeNotes ? { scopeRequired: pick(plan, ['includePrivate', 'includeNotes']) } : {}) },
  };
}
function saveReport(directory: string, operation: string, plan: RecordValue, response: unknown): { reportPath: string; reportError?: string } {
  const folder = join(directory, 'plan-reports');
  const path = join(folder, `${encodeURIComponent(String(plan.id))}-v${String(plan.version)}-${operation}-${randomUUID()}.json`);
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(`${path}.tmp`, JSON.stringify(response, null, 2) + '\n', { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
    return { reportPath: path };
  } catch {
    return { reportPath: path, reportError: 'The plan result is saved, but its detailed CLI report could not be written. Read the plan with --details.' };
  }
}
function incompleteDetails(plan: RecordValue): RecordValue {
  const filtered = Object.fromEntries(['items', 'actions', 'assignments', 'categories', 'merges'].filter((key) => Array.isArray(plan[key]))
    .map((key) => [key, records(plan[key]).filter(unfinished)]));
  const pendingIds = new Set(records(filtered.items).map((item) => item.repositoryId));
  const processedIds = new Set(records(plan.items).map((item) => item.repositoryId));
  const repositoryIds = Array.isArray(plan.repositoryIds) ? plan.repositoryIds.filter((id) => pendingIds.has(id) || !processedIds.has(id)) : undefined;
  const pendingActionIds = new Set(planActions(plan).filter(unfinished).map((action) => action.id ?? action.actionId));
  const selectPending = (value: unknown) => Array.isArray(value) ? value.filter((id) => pendingActionIds.has(id)) : [];
  const authorization = isRecord(plan.authorization) ? plan.authorization : undefined;
  const pendingAuthorization = authorization ? {
    ...authorization,
    ...Object.fromEntries(['actionIds', 'pendingActionIds', 'unconfirmedActionIds'].map((key) => [key, selectPending(authorization[key])])),
  } : undefined;
  return { ...plan, ...filtered, ...(repositoryIds ? { repositoryIds } : {}),
    selectedActionIds: selectPending(plan.selectedActionIds),
    ...(pendingAuthorization ? { authorization: pendingAuthorization } : {}),
    ...(Array.isArray(plan.needsReview) ? { needsReview: records(plan.needsReview).filter(unfinished) } : {}),
    ...(isRecord(plan.createAction) && !unfinished(plan.createAction) ? { createAction: undefined } : {}),
    executionCounts: counts(planActions(plan)), incomplete: true };
}
function summarizeCollectionPlan(plan: RecordValue, directory: string, operation: string): RecordValue {
  const summary = summarizePlan(plan, '');
  return { ...pick(summary, ['id', 'kind', 'version', 'status', 'stage', 'progress', 'categoryCount', 'actionCounts', 'authorization', 'details']),
    exceptionCount: isRecord(summary.exceptions) ? summary.exceptions.total : 0,
    ...saveReport(directory, operation, plan, plan) };
}
export function presentManagementOutput(value: unknown, directory: string, operation: string, details: boolean, incomplete: boolean): unknown {
  if (!isRecord(value)) return value;
  if (details) return incomplete ? incompleteDetails(value) : value;
  if (Array.isArray(value.items) && !value.id && !value.plan) {
    const plans = records(value.items);
    return { total: plans.length, items: plans.slice(0, PLAN_LIMIT).map((plan) => summarizeCollectionPlan(plan, directory, operation)),
      truncated: plans.length > PLAN_LIMIT, details: { command: 'pnpm --silent cli plan list --details' } };
  }
  const plan = isRecord(value.plan) ? value.plan : value;
  if (!plan.id || !plan.version) return value;
  const report = saveReport(directory, operation, plan, value);
  const summary = { ...summarizePlan(plan, report.reportPath), ...report };
  if (!isRecord(value.plan)) return summary;
  const receipts = records(value.receipts);
  return { ...pick(value, ['confirmationToken', 'exportError']), plan: summary, ...report,
    receiptCounts: counts(receipts), exceptions: { total: receipts.filter((receipt) => EXCEPTION_STATUSES.has(String(receipt.status))).length,
      samples: receipts.filter((receipt) => EXCEPTION_STATUSES.has(String(receipt.status))).slice(0, SAMPLE_LIMIT).map(sample) } };
}
