import type { Repository } from './types.js';

export interface AgentScope {
  includePrivate?: boolean; includeNotes?: boolean; includeReadme?: boolean; ids?: string[]; listId?: string;
  mode?: 'changed' | 'all'; limit?: number; offset?: number;
}

export function scopeAgentRepository(repository: Repository, scope: AgentScope): Repository | null {
  if (!repository.isStarred || repository.accessStatus !== 'accessible' || (repository.isPrivate && !scope.includePrivate)) return null;
  const enrichment = repository.enrichment;
  const allowedSummary = enrichment && (!enrichment.containsPrivate || scope.includePrivate) && (!enrichment.containsNotes || scope.includeNotes);
  return {
    ...repository,
    personal: { ...repository.personal, note: scope.includeNotes ? repository.personal.note : '' },
    readme: repository.readmeContainsPrivate && !scope.includePrivate ? '' : repository.readme,
    enrichment: allowedSummary ? enrichment : null,
  };
}
