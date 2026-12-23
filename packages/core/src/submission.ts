import { createHash } from 'node:crypto';
import { verifyCurrentMaterialContext } from './material-context.js';
import { regenerateMaterials } from './materials.js';
import type { Store } from './store.js';
import { WorkbenchError, type GitHubList, type Repository, type Suggestion, type SuggestionChange } from './types.js';

const MAX_TEXT_LENGTH = 20_000;
const MAX_ARRAY_LENGTH = 100;
const MAX_TAG_LENGTH = 100;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
function text(value: unknown, name: string, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim()) || value.length > MAX_TEXT_LENGTH) throw new WorkbenchError('INVALID_INPUT', `${name} must be text with at most ${MAX_TEXT_LENGTH} characters.`);
  return value;
}
function texts(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_ARRAY_LENGTH) throw new WorkbenchError('INVALID_INPUT', `${name} must be a text array.`);
  return [...new Set(value.map((item: unknown) => text(item, name)))].sort();
}
const equalSets = (first: string[], second: string[]) => JSON.stringify([...first].sort()) === JSON.stringify([...second].sort());
function tags(value: unknown, name: string): string[] {
  const values = texts(value, name);
  if (values.some((tag) => tag.length > MAX_TAG_LENGTH)) throw new WorkbenchError('INVALID_INPUT', `Tags must have at most ${MAX_TAG_LENGTH} characters.`);
  return [...new Set(values.map((tag) => tag.trim()))].sort();
}
function flag(value: unknown, name: string, optional = false): boolean {
  if (optional && value === undefined) return false;
  if (typeof value !== 'boolean') throw new WorkbenchError('INVALID_INPUT', `${name} must be boolean.`);
  return value;
}
function validateContext(store: Store, input: Record<string, unknown>) {
  const repository = store.requireRepository(text(input.repositoryId, 'repositoryId'));
  if (text(input.sourceVersion, 'sourceVersion') !== repository.sourceVersion)
    throw new WorkbenchError('STALE_SOURCE', 'Repository source changed; read fresh materials before submitting.');
  const receipt = store.getAgentContext(text(input.contextId, 'contextId'));
  if (!receipt || receipt.repositoryId !== repository.id || receipt.sourceVersion !== repository.sourceVersion)
    throw new WorkbenchError('INVALID_CONTEXT', 'Read a matching material context before submitting.');
  return verifyCurrentMaterialContext(store, repository, receipt, 'Allowed material or local classification context changed; read it again.');
}
function validateSources(input: Record<string, unknown>, scoped: Repository): string[] {
  const sources = texts(input.sources, 'sources');
  const fields: Record<string, string> = { description: scoped.description, topics: scoped.topics.join(' '), readme: scoped.readme, note: scoped.personal.note };
  if (sources.length === 0 || sources.some((source) => !Object.hasOwn(fields, source) || !fields[source])) throw new WorkbenchError('INVALID_SOURCE', 'sources must name nonempty allowed fields: description, topics, readme or note.');
  return sources;
}
function validateClassification(input: Record<string, unknown>, repository: Repository, scoped: Repository, lists: GitHubList[]): SuggestionChange {
  const before = texts(input.beforeListIds, 'beforeListIds');
  const after = texts(input.afterListIds, 'afterListIds');
  if (!equalSets(before, scoped.listIds)) throw new WorkbenchError('STALE_MEMBERSHIP', 'Current category membership differs from the proposed before-state.');
  if (after.some((id) => !lists.some((list) => list.id === id))) throw new WorkbenchError('INVALID_LIST', 'Use an existing category from the material context.');
  return { type: 'classification', beforeListIds: [...repository.listIds].sort(), afterListIds: [...new Set([...repository.listIds.filter((id) => !scoped.listIds.includes(id)), ...after])].sort(), uncertain: flag(input.uncertain, 'uncertain', true) };
}
function parseChange(input: Record<string, unknown>, repository: Repository, scoped: Repository, lists: GitHubList[]): SuggestionChange {
  switch (input.type) {
    case 'classification': return validateClassification(input, repository, scoped, lists);
    case 'tags': {
      const beforeTags = tags(input.beforeTags, 'beforeTags');
      if (!equalSets(beforeTags, repository.personal.tags)) throw new WorkbenchError('STALE_TAGS', 'Current tags differ from the proposed before-state.');
      return { type: 'tags', beforeTags, afterTags: tags(input.afterTags, 'afterTags') };
    }
    case 'cleanup': return { type: 'cleanup' };
    case 'new-list': return { type: 'new-list', name: text(input.name, 'name'), description: text(input.description, 'description', true), isPrivate: flag(input.isPrivate, 'isPrivate') };
    case 'rule': {
      const listId = text(input.listId, 'listId');
      const list = lists.find((item) => item.id === listId);
      if (!list || text(input.beforeRule, 'beforeRule', true) !== list.rule) throw new WorkbenchError('STALE_RULE', 'Category rule differs from the proposed before-state.');
      return { type: 'rule', listId, beforeRule: list.rule, afterRule: text(input.afterRule, 'afterRule') };
    }
    default: throw new WorkbenchError('INVALID_TYPE', 'Use summary, classification, tags, cleanup, new-list or rule.');
  }
}
export interface SubmissionReceipt { index: number; status: 'saved' | 'pending' | 'existing' | 'rejected'; code?: string; message?: string; suggestionId?: string }
function saveResult(store: Store, value: unknown, index: number): SubmissionReceipt {
  if (!isRecord(value)) throw new WorkbenchError('INVALID_INPUT', 'Each result must be an object.');
  const { repository, receipt, scoped, lists } = validateContext(store, value);
  const sources = validateSources(value, scoped);
  if (value.type === 'summary') {
    store.saveEnrichment(repository.id, { summary: text(value.content, 'content'), sources, sourceVersion: repository.sourceVersion,
      materialVersion: receipt.materialVersion, containsPrivate: receipt.containsPrivate, containsNotes: receipt.containsNotes });
    return { index, status: 'saved' };
  }
  const change = parseChange(value, repository, scoped, lists);
  const fingerprint = { repositoryId: repository.id, sourceVersion: repository.sourceVersion, change };
  const suggestion: Suggestion = { ...fingerprint, id: createHash('sha256').update(JSON.stringify(fingerprint)).digest('hex'),
    reason: text(value.reason, 'reason'), sources, createdAt: new Date().toISOString(), containsPrivate: receipt.containsPrivate, containsNotes: receipt.containsNotes };
  return { index, status: store.saveSuggestion(suggestion) ? 'pending' : 'existing', suggestionId: suggestion.id };
}
export function submitAgentResults(store: Store, values: unknown, materialDirectory: string) {
  if (!Array.isArray(values)) throw new WorkbenchError('INVALID_INPUT', 'Submission must be an array of results.');
  const receipts = values.map((value: unknown, index: number): SubmissionReceipt => {
    try { return store.transaction(() => saveResult(store, value, index)); }
    catch (cause) {
      if (cause instanceof WorkbenchError) return { index, status: 'rejected', code: cause.code, message: cause.message };
      throw cause;
    }
  });
  const exported = regenerateMaterials(store, materialDirectory);
  return { receipts, exportError: exported.error };
}
