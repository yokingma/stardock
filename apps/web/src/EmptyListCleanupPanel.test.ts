import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { EmptyListCleanupPanel, EmptyListCleanupPreview, type EmptyListCleanupPreviewPlan } from './EmptyListCleanupPanel.js';

it('separates cleanup candidates from saved task details inside the cleanup panel', () => {
  const html = renderToStaticMarkup(createElement(EmptyListCleanupPanel, { session: 'test', onChanged: () => undefined }));
  expect(html).toContain('aria-label="批量清理空分类"');
  expect(html).toContain('management-cleanup-grid');
  expect(html).toContain('选择待清理分类');
  expect(html).toContain('management-cleanup-aside');
});

it('shows every selected category name and count with the batch total', () => {
  const plan = {
    id: 'ec_test', kind: 'empty-list-cleanup', version: 1, reason: 'Retired categories', status: 'draft',
    membershipSnapshotAt: '2026-12-12T00:00:00.000Z',
    summary: { selectedCount: 2, totalMemberCount: 0 },
    actions: [
      { id: 'a1', listId: 'A', name: 'Old tools', memberCount: 0, status: 'pending' },
      { id: 'a2', listId: 'B', name: 'Old samples', memberCount: 0, status: 'pending' },
    ],
  } as unknown as EmptyListCleanupPreviewPlan;
  const html = renderToStaticMarkup(createElement(EmptyListCleanupPreview, { plan }));
  expect(html).toContain('2 个分类');
  expect(html).toContain('总成员数：0');
  expect(html).toContain('2026-12-12T00:00:00.000Z');
  expect(html).toContain('Old tools · 0 个成员');
  expect(html).toContain('Old samples · 0 个成员');
});
