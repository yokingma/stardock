import { expect, it } from 'vitest';
import { summarizeBatchPlan } from './batch-plan-finalization.js';
import type { BatchPlan } from './batch-plan-types.js';

it('summarizes only selected actions when finalizing a batch plan', () => {
  const plan = { merges: [{ actionId: 'keep', deleteOld: true, status: 'applied' }, { actionId: 'skip', deleteOld: true, status: 'failed' }], categories: [], items: [] } as unknown as BatchPlan;
  expect(summarizeBatchPlan(plan, ['keep'])).toEqual({ status: 'partial', receipts: [{ actionId: 'keep', status: 'applied', message: undefined }] });
});
