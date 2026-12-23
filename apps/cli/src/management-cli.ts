import { readFileSync } from 'node:fs';
import { WorkbenchError } from '@gh-stars/core';
import { requestHeadless } from './headless.js';
import { presentManagementOutput } from './management-output.js';
import { runNativePlanCli } from './native-execution-cli.js';

export async function runManagementCli(args: string[], directory: string): Promise<unknown> {
  const details = args.includes('--details');
  const incomplete = args.includes('--incomplete');
  const input = args.filter((argument) => argument !== '--details' && argument !== '--incomplete');
  if ((details && input[0] !== 'plan') || (incomplete && (!details || input[0] !== 'plan' || input[1] !== 'read')))
    throw new WorkbenchError('INVALID_INPUT', '--details is for plans; --incomplete requires plan read --details.');
  const value = await requestManagementCli(input, directory);
  if (input[0] === 'plan' && input[1] === 'cleanup-candidates') return value;
  return input[0] === 'plan' ? presentManagementOutput(value, directory, input[1] ?? '', details, incomplete) : value;
}
async function requestManagementCli(args: string[], directory: string): Promise<unknown> {
  const [command, operation, id, payload, ...extra] = args;
  if (command === 'plan' && operation?.startsWith('native-'))
    return runNativePlanCli([operation, id ?? '', payload ?? '', ...extra].filter((argument, index) => argument !== '' || index === 1), directory);
  if (command === 'backend-stop') {
    if (operation) throw new WorkbenchError('INVALID_INPUT', 'backend-stop takes no arguments.');
    return requestHeadless(directory, 'POST', '/api/runtime/stop');
  }
  if (command === 'sync') {
    if (operation) throw new WorkbenchError('INVALID_INPUT', 'sync takes no arguments.');
    return requestHeadless(directory, 'POST', '/api/headless/sync');
  }
  const read = (path: string | undefined): unknown => {
    if (!path) throw new WorkbenchError('INVALID_INPUT', 'A JSON file or - for stdin is required.');
    return JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8')) as unknown;
  };
  if (command === 'plan' && operation === 'cleanup-candidates') {
    if (payload || extra.length) throw new WorkbenchError('INVALID_INPUT', 'cleanup-candidates accepts one optional scope JSON file.');
    const scope = id ? read(id) : {};
    if (!scope || typeof scope !== 'object' || Array.isArray(scope))
      throw new WorkbenchError('INVALID_INPUT', 'Scope must be a JSON object.');
    const values = scope as Record<string, unknown>;
    const query = new URLSearchParams();
    for (const key of ['includePrivate', 'includeNotes']) {
      if (!(key in values)) continue;
      if (typeof values[key] !== 'boolean') throw new WorkbenchError('INVALID_INPUT', `${key} must be a boolean.`);
      query.set(key, String(values[key]));
    }
    const suffix = query.size ? `?${query}` : '';
    return requestHeadless(directory, 'GET', `/api/empty-list-cleanup-candidates${suffix}`);
  }
  if (command !== 'plan' || extra.length)
    throw new WorkbenchError('INVALID_INPUT', 'Use cli help for plan commands.');
  if (operation === 'create' && !payload) {
    const input = read(id);
    const kind = input && typeof input === 'object' && 'kind' in input ? input.kind : undefined;
    const endpoint =
      kind === 'batch'
        ? '/api/batch-plans'
        : kind === 'empty-list-cleanup'
          ? '/api/empty-list-cleanups'
        : kind === 'create-list'
          ? '/api/list-create-plans'
          : ['update-list', 'delete-list'].includes(String(kind))
            ? '/api/list-plans'
            : '/api/plans';
    return requestHeadless(directory, 'POST', endpoint, input);
  }
  if (operation === 'list' && !payload) {
    const query = id ? `?${new URLSearchParams(read(id) as Record<string, string>)}` : '';
    const responses = await Promise.all(
      ['plans', 'list-create-plans', 'list-plans', 'batch-plans', 'empty-list-cleanups'].map((collection) =>
        requestHeadless(directory, 'GET', `/api/${collection}${query}`),
      ),
    );
    return {
      items: responses.flatMap((response) => {
        if (
          !response ||
          typeof response !== 'object' ||
          !('items' in response) ||
          !Array.isArray(response.items)
        )
          throw new WorkbenchError('INVALID_RESPONSE', 'Invalid plan collection response.');
        return response.items as unknown[];
      }),
    };
  }
  if (!id) throw new WorkbenchError('INVALID_INPUT', 'A plan ID is required.');
  const collection = id.startsWith('bp_')
    ? 'batch-plans'
    : id.startsWith('lc_')
      ? 'list-create-plans'
      : id.startsWith('ec_')
        ? 'empty-list-cleanups'
      : id.startsWith('lm_')
        ? 'list-plans'
        : 'plans';
  const path = `/api/${collection}/${encodeURIComponent(id)}`;
  if (operation === 'read')
    return requestHeadless(
      directory,
      'GET',
      `${path}${payload ? `?${new URLSearchParams(read(payload) as Record<string, string>)}` : ''}`,
    );
  if (operation === 'edit') return requestHeadless(directory, 'PUT', path, read(payload));
  if (
    operation === 'confirm' ||
    operation === 'apply' ||
    operation === 'resume' ||
    operation === 'structure-confirm' ||
    operation === 'refresh' ||
    operation === 'items'
  )
    return requestHeadless(directory, 'POST', `${path}/${operation}`, read(payload));
  throw new WorkbenchError('INVALID_COMMAND', 'Use cli help for plan commands.');
}

export function managementExitCode(value: unknown): number {
  if (!value || typeof value !== 'object') return 0;
  const result = value as Record<string, unknown>;
  if (result.exportError || result.reportError || result.state === 'failed') return 1;
  if (result.receiptCounts && typeof result.receiptCounts === 'object' && Object.entries(result.receiptCounts).some(([status, count]) => ['conflict', 'failed', 'unknown', 'rejected'].includes(status) && Number(count) > 0)) return 1;
  if (
    result.plan &&
    typeof result.plan === 'object' &&
    (('reportError' in result.plan && result.plan.reportError) ||
    'status' in result.plan &&
    ['partial', 'failed', 'unknown'].includes(String(result.plan.status)))
  )
    return 1;
  if (
    Array.isArray(result.receipts) &&
    result.receipts.some(
      (receipt: unknown) =>
        receipt &&
        typeof receipt === 'object' &&
        'status' in receipt &&
        ['conflict', 'failed', 'unknown', 'rejected'].includes(String(receipt.status)),
    )
  )
    return 1;
  return 0;
}
