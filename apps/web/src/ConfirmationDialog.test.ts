import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ConfirmationDialog } from './ConfirmationDialog.js';

vi.mock('./components/ui/Dialog.js', () => {
  const passthrough = ({ children }: { children: React.ReactNode }) => children;
  return {
    Dialog: passthrough,
    DialogContent: passthrough,
    DialogDescription: passthrough,
    DialogFooter: passthrough,
    DialogHeader: passthrough,
    DialogTitle: passthrough,
  };
});

it('shows progress and disables both dialog actions while an operation is running', () => {
  const html = renderToStaticMarkup(createElement(ConfirmationDialog, {
    open: true,
    onOpenChange: () => undefined,
    title: 'Confirm category change',
    description: 'Review the change.',
    onConfirm: () => undefined,
    loading: true,
    loadingMessage: 'Updating GitHub category membership…',
    children: createElement('p', null, 'Move project to Tools'),
  }));

  expect(html).toContain('Updating GitHub category membership…');
  expect(html).toContain('aria-busy="true"');
  expect(html).toMatch(/disabled=""[^>]*>取消<\/button>/);
  expect(html).toMatch(/disabled=""[^>]*>确认应用<\/button>/);
});
