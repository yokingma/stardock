import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { WorkbenchError } from '@gh-stars/core';
import { readRuntime } from '../../server/src/runtime.js';

async function discover(directory: string) {
  const owner = readRuntime(directory);
  if (!owner) return null;
  try {
    const response = await fetch(`${owner.origin}/api/runtime`, {
      headers: { 'X-Workbench-Runtime': owner.instanceId },
      signal: AbortSignal.timeout(1000),
    });
    const value: unknown = await response.json();
    if (
      !response.ok ||
      !value ||
      typeof value !== 'object' ||
      !('instanceId' in value) ||
      value.instanceId !== owner.instanceId
    )
      return null;
    return owner;
  } catch {
    return null;
  }
}
export async function ensureRuntime(directory: string) {
  const existing = await discover(directory);
  if (existing) return existing;
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', fileURLToPath(new URL('../../server/src/main.ts', import.meta.url))],
    {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)),
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, GH_STARS_DATA_DIR: directory, GH_STARS_HEADLESS: '1' },
    },
  );
  child.on('error', () => undefined);
  child.unref();
  for (let attempt = 0; attempt < 80; attempt += 1) {
    await delay(100);
    const owner = await discover(directory);
    if (owner) return owner;
  }
  throw new WorkbenchError(
    'RUNTIME_UNAVAILABLE',
    'Cannot start the local backend. Check its port and data directory.',
  );
}
export async function requestHeadless(
  directory: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const owner = await ensureRuntime(directory);
  const bootstrap = await fetch(`${owner.origin}/api/bootstrap`, { signal: AbortSignal.timeout(5000) });
  const value: unknown = await bootstrap.json();
  if (
    !bootstrap.ok ||
    !value ||
    typeof value !== 'object' ||
    !('session' in value) ||
    typeof value.session !== 'string'
  )
    throw new WorkbenchError('RUNTIME_UNAVAILABLE', 'Invalid backend handshake.');
  const response = await fetch(`${owner.origin}${path}`, {
    method,
    headers: {
      Origin: owner.origin,
      'X-Workbench-Session': value.session,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result: unknown = await response.json();
  if (!response.ok)
    throw new WorkbenchError(
      'HEADLESS_REQUEST_FAILED',
      result && typeof result === 'object' && 'error' in result && typeof result.error === 'string'
        ? result.error
        : 'Local management request failed.',
    );
  return result;
}
