import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAgentMaterialStatus, openStore, readAgentMaterials, regenerateMaterials, searchAgentMaterials, submitAgentResults, WorkbenchError, type AgentScope } from '@gh-stars/core';

const DEFAULT_SEARCH_LIMIT = 50;
const MAX_LIMIT = 100;
export const CLI_HELP = `gh-stars: local Agent access and reviewed classification plans
  pnpm cli search "keywords" [--list ID] [--tag TAG] [--language NAME] [--offset N] [--limit N]
  pnpm cli read [--id ID ...] [--list ID] [--all] [--include-readme] [--offset N] [--limit N]
  pnpm cli status
  pnpm cli submit <json-file|->
  pnpm cli rebuild
  pnpm cli sync
  pnpm cli backend-stop
  pnpm cli plan create <json-file|->
  pnpm cli plan list [scope-json-file] [--details]
  pnpm cli plan cleanup-candidates [scope-json-file] lists names and member counts from the last complete snapshot
  pnpm cli plan read ID [scope-json-file] [--details [--incomplete]]
  pnpm cli plan edit ID <json-file|->
  pnpm cli plan structure-confirm ID <json-file|->
  pnpm cli plan items ID <json-file|->
  pnpm cli plan refresh ID <json-file|-> rechecks only source Lists in a saved retirement plan
  pnpm cli plan confirm ID <json-file|->
  pnpm cli plan apply ID <json-file|->
  pnpm cli plan resume ID <json-file|->
  pnpm cli plan native-guide ID [scope-json-file]
  pnpm cli plan native-receipt ID <receipt-json-file|->
  pnpm cli plan native-reconcile ID all
  pnpm cli plan create <json-file|-> with kind "empty-list-cleanup" previews selected empty Lists; edit its listIds before one deletion confirmation
  pnpm cli help
Plan commands default to bounded summaries and private report links; --details returns exact actions and receipts.
plan read --details --incomplete returns unfinished records for selective recovery; scope files still apply.
Search/read default to public accessible current Stars, without notes/private-derived material.
Only after an explicit user request add --include-private and/or --include-notes for this task.
read returns concise source-backed material; --include-readme adds allowed cached README only when needed.
read defaults to changed/unorganized material; --all or --id explicitly reads completed material too.
status reports cachedAt (the last complete snapshot time), the latest sync state and material gaps offline; run pnpm sync only when newer remote state is needed.
submit accepts an array; each item has repositoryId, sourceVersion, contextId, type and sources.
See skills/manage-github-stars/references/submission.md for result types. Partial failures return exit 1 and per-item receipts.
GH_STARS_DATA_DIR selects the existing local data directory. Never edit generated public/ files as primary data.`;
export interface CliResult { exitCode: number; data: unknown }
function count(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) throw new WorkbenchError('INVALID_INPUT', 'Counts must be nonnegative integers.');
  return parsed;
}
function parseOptions(args: string[]) {
  const parsed = parseArgs({ args, strict: true, allowPositionals: true, options: {
    id: { type: 'string', multiple: true }, list: { type: 'string' }, tag: { type: 'string' }, language: { type: 'string' },
    offset: { type: 'string' }, limit: { type: 'string' }, all: { type: 'boolean' },
    'include-readme': { type: 'boolean' }, 'include-private': { type: 'boolean' }, 'include-notes': { type: 'boolean' },
  } });
  const scope: AgentScope = { ids: parsed.values.id, listId: parsed.values.list, mode: parsed.values.all ? 'all' : 'changed',
    includeReadme: parsed.values['include-readme'], includePrivate: parsed.values['include-private'], includeNotes: parsed.values['include-notes'],
    offset: count(parsed.values.offset, 0), limit: Math.min(MAX_LIMIT, count(parsed.values.limit, DEFAULT_SEARCH_LIMIT)) };
  if (scope.limit === 0) throw new WorkbenchError('INVALID_INPUT', 'limit must be at least 1.');
  return { ...parsed, scope };
}
export function runCli(args: string[], directory: string, stdin = ''): CliResult {
  const [command = 'help', ...rest] = args;
  if (command === 'help' || command === '--help') return { exitCode: 0, data: { help: CLI_HELP } };
  const store = openStore(join(directory, 'stars.sqlite'));
  try {
    if (command === 'status') {
      if (rest.length !== 0) throw new WorkbenchError('INVALID_INPUT', 'status takes no arguments.');
      const latest = store.getSyncStatus();
      const sync = latest ? {
        startedAt: latest.startedAt, finishedAt: latest.finishedAt, state: latest.state,
        readmeState: latest.readmeState, starsComplete: latest.starsComplete, listsComplete: latest.listsComplete,
      } : null;
      return { exitCode: 0, data: { cachedAt: store.getLastCompletedSyncStatus()?.finishedAt ?? null, sync, materials: getAgentMaterialStatus(store) } };
    }
    if (command === 'submit') {
      if (rest.length !== 1) throw new WorkbenchError('INVALID_INPUT', 'submit requires exactly one JSON file or - for stdin.');
      const result = submitAgentResults(store, JSON.parse(rest[0] === '-' ? stdin : readFileSync(rest[0], 'utf8')) as unknown, join(directory, 'public'));
      return { exitCode: result.exportError || result.receipts.some((receipt) => receipt.status === 'rejected') ? 1 : 0, data: result };
    }
    if (command === 'rebuild') {
      if (rest.length !== 0) throw new WorkbenchError('INVALID_INPUT', 'rebuild takes no arguments.');
      store.rebuildSearchIndex();
      const result = regenerateMaterials(store, join(directory, 'public'));
      return { exitCode: result.error ? 1 : 0, data: result };
    }
    const options = parseOptions(rest);
    if (command === 'read') {
      if (options.positionals.length !== 0) throw new WorkbenchError('INVALID_INPUT', 'read uses --id or --list rather than positional arguments.');
      const data = readAgentMaterials(store, options.scope);
      return { exitCode: data.excludedIds.length > 0 ? 1 : 0, data };
    }
    if (command === 'search') return { exitCode: 0, data: searchAgentMaterials(store, { ...options.scope, query: options.positionals.join(' '), tag: options.values.tag, language: options.values.language }) };
    throw new WorkbenchError('INVALID_COMMAND', 'Use search, read, submit, rebuild or help.');
  } catch (cause) {
    const code = cause instanceof WorkbenchError ? cause.code : cause instanceof SyntaxError ? 'INVALID_JSON' : 'CLI_ERROR';
    const message = cause instanceof WorkbenchError ? cause.message : 'Local CLI operation failed. Check command arguments, JSON format and local file permissions.';
    return { exitCode: 1, data: { error: message, code } };
  } finally { store.close(); }
}
