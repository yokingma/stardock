import type { Hono } from 'hono';
import {
  applyPlan,
  confirmPlan,
  createMembershipPlan,
  isPlanReadable,
  presentPlan,
  recordInput,
  requirePlan,
  requirePlanScope,
  updateMembershipPlan,
  WorkbenchError,
  type MembershipPlan,
} from '@gh-stars/core';
import type { AppOptions } from './app.js';

function scopeFromQuery(c: {
  req: { query(name: string): string | undefined };
}): Pick<MembershipPlan, 'includePrivate' | 'includeNotes'> {
  return {
    includePrivate: c.req.query('includePrivate') === 'true',
    includeNotes: c.req.query('includeNotes') === 'true',
  };
}
export function registerPlanRoutes(
  app: Hono,
  options: AppOptions,
  serialize: <T>(operation: () => Promise<T>) => Promise<T>,
): void {
  app.post('/api/plans', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const plan = await serialize(async () => createMembershipPlan(options.store, input));
    return c.json(presentPlan(options.store, plan), 201);
  });
  app.get('/api/plans', (c) => {
    const scope = scopeFromQuery(c);
    const items = options.store
      .getManagementPlans()
      .filter((plan) => isPlanReadable(options.store, plan, scope));
    return c.json({ items: items.map((plan) => presentPlan(options.store, plan)) });
  });
  app.get('/api/plans/:id', (c) => {
    const plan = requirePlan(options.store, c.req.param('id'));
    const scope = scopeFromQuery(c);
    if (!isPlanReadable(options.store, plan, scope))
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'This plan is outside the current material scope.');
    return c.json(presentPlan(options.store, plan));
  });
  app.put('/api/plans/:id', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    return c.json(
      presentPlan(
        options.store,
        await serialize(async () => {
          requirePlanScope(requirePlan(options.store, c.req.param('id')), input);
          return updateMembershipPlan(options.store, c.req.param('id'), input);
        }),
      ),
    );
  });
  app.post('/api/plans/:id/confirm', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const plan = await serialize(async () => {
      requirePlanScope(requirePlan(options.store, c.req.param('id')), input);
      return confirmPlan(options.store, c.req.param('id'), input);
    });
    return c.json({ plan: presentPlan(options.store, plan), confirmationToken: plan.confirmationToken });
  });
  app.post('/api/plans/:id/apply', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const management = options.management;
    if (!management) throw new WorkbenchError('UNAVAILABLE', 'GitHub management is not available.');
    return c.json(
      await serialize(async () => {
        requirePlanScope(requirePlan(options.store, c.req.param('id')), input);
        return applyPlan(options.store, management, options.materials, c.req.param('id'), input);
      }),
    );
  });
}
