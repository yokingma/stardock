import { afterEach, expect, it, vi } from 'vitest';
import { refreshProjectMaterials } from './material-refresh.js';

afterEach(() => vi.unstubAllGlobals());

it('sends a selected repository ID to the session-protected materials refresh endpoint', async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ accepted: true }), { status: 202 }));
  vi.stubGlobal('fetch', fetch);

  await refreshProjectMaterials('local-session', 'R_1');
  expect(fetch).toHaveBeenCalledWith('/api/materials/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Session': 'local-session' },
    body: JSON.stringify({ repositoryId: 'R_1' }),
  });
});

it('requests the default due-material scope when no project is selected', async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ accepted: true }), { status: 202 }));
  vi.stubGlobal('fetch', fetch);

  await refreshProjectMaterials('local-session');
  expect(fetch).toHaveBeenCalledWith('/api/materials/refresh', expect.objectContaining({ body: '{}' }));
});
