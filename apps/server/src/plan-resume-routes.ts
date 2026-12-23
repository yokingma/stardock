import { dirname } from 'node:path';
import type { Hono } from 'hono';
import {
  checkBatchScope,
  checkCreateListScope,
  checkListPlanScope,
  recordInput,
  requireBatchPlan,
  requireCreateListPlan,
  requireListPlan,
  requirePlan,
  requirePlanScope,
  resumeBatchPlan,
  resumeCreateListPlan,
  resumeListManagementPlan,
  resumeMembershipPlan,
  WorkbenchError,
} from '@gh-stars/core';
import type { AppOptions } from './app.js';

export function registerPlanResumeRoutes(
  app: Hono,
  options: AppOptions,
  serialize: <T>(work: () => Promise<T>) => Promise<T>,
): void {
  const routes = [
    {
      collection: 'plans',
      check: (id: string, input: Record<string, unknown>) =>
        requirePlanScope(requirePlan(options.store, id), input),
      resume: resumeMembershipPlan,
    },
    {
      collection: 'list-create-plans',
      check: (id: string, input: Record<string, unknown>) =>
        checkCreateListScope(requireCreateListPlan(options.store, id), input),
      resume: resumeCreateListPlan,
    },
    {
      collection: 'list-plans',
      check: (id: string, input: Record<string, unknown>) =>
        checkListPlanScope(requireListPlan(options.store, id), input),
      resume: resumeListManagementPlan,
    },
    {
      collection: 'batch-plans',
      check: (id: string, input: Record<string, unknown>) =>
        checkBatchScope(requireBatchPlan(options.store, id), input),
      resume: (...args: Parameters<typeof resumeMembershipPlan>) =>
        resumeBatchPlan(...args, dirname(options.materials)),
    },
  ];
  for (const route of routes)
    app.post(`/api/${route.collection}/:id/resume`, async (c) => {
      const input = recordInput(await c.req.json<unknown>());
      const remote = options.management;
      if (!remote) throw new WorkbenchError('UNAVAILABLE', 'GitHub management unavailable.');
      return c.json(
        await serialize(async () => {
          route.check(c.req.param('id'), input);
          return route.resume(options.store, remote, options.materials, c.req.param('id'), input);
        }),
      );
    });
}
