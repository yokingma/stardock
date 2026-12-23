import { expect, it } from 'vitest';
import { MaterialRefreshTask } from './material-refresh-task.js';

it('coalesces repeated material IDs while preserving queue order', () => {
  const task = new MaterialRefreshTask(7, ['R1', 'R2', 'R1']);
  expect(task.run).toBe(7);
  expect(task.size).toBe(2);
  expect(task.add(['R2', 'R3'])).toEqual(['R3']);
  expect(task.next()).toBe('R1');
  expect(task.next()).toBe('R2');
  expect(task.next()).toBe('R3');
  expect(task.next()).toBeUndefined();
});
