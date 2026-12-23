import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { BatchPlanPanel, BatchPlanPreview, type BatchPreview } from './BatchPlanPanel.js';

it('organizes saved plans into a selectable task list and separate detail area', () => {
  const html = renderToStaticMarkup(createElement(BatchPlanPanel, { session: 'test', onChanged: () => undefined }));
  expect(html).toContain('aria-label="已保存的分类整理任务"');
  expect(html).toContain('management-task-toolbar');
  expect(html).toContain('management-subsection');
  expect(html).toContain('暂无任务');
});

it('shows the whole task and limits change confirmation to unauthorized operations', () => {
  const plan = {
    id: 'bp_test', reason: 'Organize tools', reportPath: '/local/plans/report.md',
    categories: [{ key: 'tools', name: 'Tools', description: 'Developer tools', boundary: 'Build software', actionId: 'create', status: 'pending', count: 1 }],
    items: [{ id: 'item', repositoryId: 'R', nameWithOwner: 'owner/compiler', beforeLists: [{ id: 'OLD', name: 'Old tools' }], beforeListIds: ['OLD'], afterCategoryKeys: ['tools'], afterListIds: [], reason: 'Compiler', status: 'pending' }],
    merges: [{ actionId: 'delete', listId: 'OLD', name: 'Old tools', targetCategoryKey: 'tools', deleteOld: true, status: 'pending', coverageComplete: false, knownMemberCount: 1, blockReason: '成员覆盖不足' }],
  } as unknown as BatchPreview;
  const full = renderToStaticMarkup(createElement(BatchPlanPreview, { plan }));
  expect(full).toContain('Developer tools');
  expect(full).toContain('Old tools');
  expect(full).not.toContain('OLD');
  expect(full).toContain('Compiler');
  expect(full).toContain('owner/compiler');
  expect(full).toContain('原归属 Old tools');
  expect(full).toContain('1 个项目');
  expect(full).toContain('覆盖不足，已知 1 个成员');
  expect(full).toContain('成员覆盖不足');
  const delta = renderToStaticMarkup(createElement(BatchPlanPreview, { plan, actionIds: ['delete'] }));
  expect(delta).toContain('Old tools');
  expect(delta).not.toContain('Compiler');
  expect(delta).not.toContain('Developer tools');
});

it('shows source read time, coverage and undecided or unclassified outcomes', () => {
  const plan = {
    reportPath: '/local/report', categories: [],
    items: [{ id: 'i', nameWithOwner: 'owner/tool', beforeLists: [], afterCategoryKeys: [], afterListIds: [],
      reason: 'Needs a decision', status: 'pending', uncertain: true, membershipOutcome: 'undecided' }],
    merges: [{ actionId: 'd', name: 'Old', deleteOld: true, coverageComplete: true, scopeComplete: true,
      memberCount: 1, memberSnapshotAt: '2026-12-14T00:00:00.000Z', status: 'pending' }],
  } as unknown as BatchPreview;
  const html = renderToStaticMarkup(createElement(BatchPlanPreview, { plan }));
  expect(html).toContain('2026-12-14T00:00:00.000Z');
  expect(html).toContain('待判定');
  const decided = { ...plan, items: plan.items.map((item) => ({ ...item, uncertain: false, membershipOutcome: 'unclassified' as const })) };
  expect(renderToStaticMarkup(createElement(BatchPlanPreview, { plan: decided }))).toContain('无分类归属');
});
