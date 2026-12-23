import { expect, it } from 'vitest';
import { managementExitCode } from './management-cli.js';

it('reports failed sync, partial writes and export errors as nonzero outcomes', () => {
  expect(managementExitCode({ state: 'failed' })).toBe(1);
  expect(managementExitCode({ plan: { status: 'partial' } })).toBe(1);
  expect(managementExitCode({ receipts: [{ status: 'unknown' }] })).toBe(1);
  expect(managementExitCode({ exportError: 'Cannot write reports' })).toBe(1);
  expect(
    managementExitCode({
      plan: { status: 'complete' },
      receipts: [{ status: 'applied' }],
      exportError: null,
    }),
  ).toBe(0);
  expect(managementExitCode({ items: [] })).toBe(0);
});
