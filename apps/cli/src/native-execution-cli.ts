import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openStore, prepareNativeBatchReceipt, recordNativeBatchReceipt, WorkbenchError } from '@gh-stars/core';
import { requestHeadless } from './headless.js';

interface NativeReceiptArtifact {
  planId: string;
  scope: { includePrivate: boolean; includeNotes: boolean };
  receipt: { receiptId: string; planVersion: number; actionId: string; accountId: string; remoteId: string };
}
type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
function readJson(path: string): unknown {
  try { return JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8')) as unknown; }
  catch (error) {
    if (error instanceof SyntaxError) throw new WorkbenchError('INVALID_JSON', 'Native receipt must be valid JSON.');
    throw new WorkbenchError('INVALID_INPUT', 'Native receipt file could not be read.');
  }
}
function scopeFrom(value: unknown): NativeReceiptArtifact['scope'] {
  if (value === undefined) return { includePrivate: false, includeNotes: false };
  if (!isRecord(value) || (value.includePrivate !== undefined && typeof value.includePrivate !== 'boolean') ||
      (value.includeNotes !== undefined && typeof value.includeNotes !== 'boolean'))
    throw new WorkbenchError('INVALID_INPUT', 'Scope flags must be booleans.');
  return { includePrivate: value.includePrivate === true, includeNotes: value.includeNotes === true };
}
function receiptPayload(value: unknown): RecordValue {
  if (!isRecord(value)) throw new WorkbenchError('INVALID_INPUT', 'Native receipt must be a JSON object.');
  return value;
}
function artifactPath(directory: string, planId: string, receiptId: string): string {
  return join(directory, 'native-execution-receipts', encodeURIComponent(planId), `${receiptId}.json`);
}
function sameArtifact(existing: unknown, expected: NativeReceiptArtifact): boolean {
  if (!isRecord(existing) || !isRecord(existing.scope) || !isRecord(existing.receipt)) return false;
  return existing.planId === expected.planId &&
    existing.scope.includePrivate === expected.scope.includePrivate && existing.scope.includeNotes === expected.scope.includeNotes &&
    existing.receipt.receiptId === expected.receipt.receiptId && existing.receipt.planVersion === expected.receipt.planVersion &&
    existing.receipt.actionId === expected.receipt.actionId && existing.receipt.accountId === expected.receipt.accountId &&
    existing.receipt.remoteId === expected.receipt.remoteId;
}
function persistArtifact(directory: string, artifact: NativeReceiptArtifact): string {
  const path = artifactPath(directory, artifact.planId, artifact.receipt.receiptId);
  const folder = join(directory, 'native-execution-receipts', encodeURIComponent(artifact.planId));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  chmodSync(folder, 0o700);
  if (existsSync(path)) {
    if (sameArtifact(readJson(path), artifact)) return path;
    throw new WorkbenchError('CONFLICT', 'Receipt ID already has a different local artifact.');
  }
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(artifact, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    chmodSync(temporary, 0o600);
    renameSync(temporary, path);
    return path;
  } catch {
    rmSync(temporary, { force: true });
    throw new WorkbenchError('LOCAL_WRITE_FAILED', 'Native receipt could not be saved locally; do not repeat the GitHub operation.');
  }
}
function readArtifact(path: string, planId: string): NativeReceiptArtifact {
  const value = readJson(path);
  if (!isRecord(value) || value.planId !== planId || !isRecord(value.scope) || !isRecord(value.receipt))
    throw new WorkbenchError('INVALID_INPUT', 'Receipt file does not match this plan.');
  const { receipt } = value;
  if (typeof receipt.receiptId !== 'string' || typeof receipt.planVersion !== 'number' || typeof receipt.actionId !== 'string' ||
      typeof receipt.accountId !== 'string' || typeof receipt.remoteId !== 'string')
    throw new WorkbenchError('INVALID_INPUT', 'Receipt file is missing required action identifiers.');
  return { planId, scope: scopeFrom(value.scope), receipt: {
    receiptId: receipt.receiptId, planVersion: receipt.planVersion, actionId: receipt.actionId,
    accountId: receipt.accountId, remoteId: receipt.remoteId,
  } };
}

export async function runNativePlanCli(args: string[], directory: string): Promise<unknown> {
  const [operation, id, payload, scopePath, ...extra] = args;
  if (!id || extra.length) throw new WorkbenchError('INVALID_INPUT', 'A plan ID and valid native execution arguments are required.');
  if (operation === 'native-guide') {
    if (scopePath) throw new WorkbenchError('INVALID_INPUT', 'native-guide accepts at most one scope JSON file.');
    const guideInput = payload ? readJson(payload) : {};
    const scope = scopeFrom(guideInput);
    const actionId = isRecord(guideInput) ? guideInput.actionId : undefined;
    if (actionId !== undefined && (typeof actionId !== 'string' || !actionId))
      throw new WorkbenchError('INVALID_INPUT', 'actionId must be a non-empty authorized action ID.');
    const query = new URLSearchParams({ includePrivate: String(scope.includePrivate), includeNotes: String(scope.includeNotes),
      ...(typeof actionId === 'string' ? { actionId } : {}) });
    return requestHeadless(directory, 'GET', `/api/batch-plans/${encodeURIComponent(id)}/native-guide?${query}`);
  }
  if (operation === 'native-receipt') {
    if (!payload || scopePath) throw new WorkbenchError('INVALID_INPUT', 'native-receipt requires one JSON file or - for stdin.');
    const store = openStore(join(directory, 'stars.sqlite'));
    try {
      const input = receiptPayload(readJson(payload));
      const receipt = prepareNativeBatchReceipt(store, id, { ...input, receiptId: input.receiptId ?? randomUUID() });
      const artifact: NativeReceiptArtifact = {
        planId: id,
        scope: scopeFrom(input),
        receipt: { receiptId: receipt.receiptId, planVersion: receipt.planVersion, actionId: receipt.actionId,
          accountId: receipt.accountId, remoteId: receipt.remoteId },
      };
      const receiptPath = persistArtifact(directory, artifact);
      const recorded = recordNativeBatchReceipt(store, id, { ...artifact.receipt, ...artifact.scope }, directory);
      return { receipt: artifact.receipt, receiptStatus: recorded.receipt.status, receiptPath, reportError: recorded.plan.reportError ?? null,
        reconcileCommand: `pnpm --silent cli plan native-reconcile ${id} all` };
    } finally { store.close(); }
  }
  if (operation === 'native-reconcile') {
    if (!payload || scopePath) throw new WorkbenchError('INVALID_INPUT', 'native-reconcile requires a saved receipt file or all; its saved material scope cannot be widened.');
    const artifacts = payload === 'all' ? readSavedArtifacts(directory, id) : [readArtifact(payload, id)];
    const scopes = new Set(artifacts.map((artifact) => `${artifact.scope.includePrivate}:${artifact.scope.includeNotes}`));
    if (scopes.size !== 1) throw new WorkbenchError('INVALID_INPUT', 'Reconcile receipts with different material scopes separately.');
    if (artifacts.length > 100) throw new WorkbenchError('INVALID_INPUT', 'Reconcile at most 100 native receipts per request.');
    return requestHeadless(directory, 'POST', `/api/batch-plans/${encodeURIComponent(id)}/native-reconcile`, {
      ...artifacts[0].scope, receipts: artifacts.map((artifact) => artifact.receipt),
    });
  }
  throw new WorkbenchError('INVALID_COMMAND', 'Use native-guide, native-receipt or native-reconcile.');
}

function readSavedArtifacts(directory: string, planId: string): NativeReceiptArtifact[] {
  const folder = join(directory, 'native-execution-receipts', encodeURIComponent(planId));
  if (!existsSync(folder)) throw new WorkbenchError('NOT_FOUND', 'No local native receipts are saved for this plan.');
  const artifacts = readdirSync(folder).filter((name) => name.endsWith('.json')).sort()
    .map((name) => readArtifact(join(folder, name), planId));
  if (!artifacts.length) throw new WorkbenchError('NOT_FOUND', 'No local native receipts are saved for this plan.');
  return artifacts;
}
