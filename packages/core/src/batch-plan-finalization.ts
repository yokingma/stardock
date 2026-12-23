import type { BatchPlan } from './batch-plan-types.js';

type BatchActionGroup = { actionId?: string; id?: string; status: string; message?: string };
export interface BatchFinalization {
  status: 'complete' | 'partial';
  receipts: Array<{ actionId: string; status: string; message?: string }>;
}

export function summarizeBatchPlan(plan: BatchPlan, actionIds: readonly string[], order: readonly ('merges' | 'categories' | 'items')[] = ['merges', 'categories', 'items']): BatchFinalization {
  const selected = new Set(actionIds);
  const groups: Record<'merges' | 'categories' | 'items', readonly BatchActionGroup[]> = { merges: plan.merges, categories: plan.categories, items: plan.items };
  const actions = order.flatMap((group) => groups[group].filter((action) => selected.has(action.actionId ?? action.id!)));
  const statusActions: BatchActionGroup[] = [
    ...plan.merges.filter((merge) => merge.deleteOld),
    ...plan.categories.filter((action) => selected.has(action.actionId)),
    ...plan.items.filter((action) => selected.has(action.id)),
  ];
  return {
    status: statusActions.length > 0 && statusActions.every((action) => action.status === 'applied') ? 'complete' : 'partial',
    receipts: actions.map((action) => ({ actionId: action.actionId ?? action.id!, status: action.status, message: action.message })),
  };
}
