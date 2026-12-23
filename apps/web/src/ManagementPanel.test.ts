import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from 'vitest';
import type { ManagementOperation } from '@gh-stars/core';
import { describeOperation, ManagementOutcome, ManagementPanel } from './ManagementPanel.js';

it('shows exact before and after values when previewing a category edit', () => {
  const operation: ManagementOperation = {
    type: 'update-list', id: 'L_1',
    before: { name: 'One', description: 'old description', isPrivate: false },
    after: { name: 'One renamed', description: 'new description', isPrivate: false },
  };
  expect(describeOperation(operation, [], [])).toBe('修改分类“One”：名称“One” → “One renamed”；描述“old description” → “new description”');
});

it('includes the description when previewing a new category', () => {
  const operation: ManagementOperation = {
    type: 'create-list', list: { name: 'Rust', description: 'Rust projects', isPrivate: true },
  };
  expect(describeOperation(operation, [], [])).toContain('描述：“Rust projects”');
});

it('announces completed management results outside the confirmation dialog', () => {
  const html = renderToStaticMarkup(createElement(ManagementOutcome, {
    message: '删除结果无法核实，请先刷新远端分类。',
  }));
  expect(html).toContain('role="status"');
  expect(html).toContain('删除结果无法核实，请先刷新远端分类。');
});

it("groups creation and return before the title in the management header", () => {
  const html = renderToStaticMarkup(createElement(ManagementPanel, {
    lists: [], session: "test", onChanged: () => undefined, onClose: () => undefined,
  }));
  expect(html.indexOf("返回项目库")).toBeLessThan(html.indexOf("分类管理"));
  expect(html.indexOf("新建分类")).toBeLessThan(html.indexOf("返回项目库"));
});

it("labels return navigation with the actual prior view", () => {
  const html = renderToStaticMarkup(createElement(ManagementPanel, {
    lists: [], session: "test", onChanged: () => undefined, onClose: () => undefined,
    returnLabel: "返回项目详情",
  }));
  expect(html).toContain("返回项目详情");
});

it("places batch tools after the category list and editor in a dedicated region", () => {
  const html = renderToStaticMarkup(createElement(ManagementPanel, {
    lists: [], session: "test", onChanged: () => undefined, onClose: () => undefined,
  }));
  const list = html.indexOf('aria-label="选择要编辑的分类"');
  const editor = html.indexOf('aria-label="分类编辑"');
  const tools = html.indexOf('aria-label="分类整理工具"');
  expect(list).toBeGreaterThan(-1);
  expect(editor).toBeGreaterThan(list);
  expect(tools).toBeGreaterThan(editor);
  const toolsMarkup = html.slice(tools);
  expect(toolsMarkup).toMatch(/aria-pressed="true"[^>]*>.*已保存的分类整理任务<\/button>/);
  expect(toolsMarkup).toMatch(/aria-pressed="false"[^>]*>.*批量清理空分类<\/button>/);
  expect(toolsMarkup).toMatch(/<div id="[^"]+" hidden=""><section[^>]+aria-label="批量清理空分类"/);
});
