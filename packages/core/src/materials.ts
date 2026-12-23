import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from './store.js';
import type { Repository } from './types.js';

export interface ExportResult { exported: number; error: string | null }
const materialFilename = (id: string) => `${Buffer.from(id).toString('base64url')}.md`;

export function renderMaterial(repository: Repository): string {
  const summary = repository.enrichment && !repository.enrichment.containsPrivate && !repository.enrichment.containsNotes ? repository.enrichment.summary : '';
  return [`# ${repository.nameWithOwner}`, '', `Repository ID: ${repository.id}`, `Source version: ${repository.sourceVersion}`,
    `URL: ${repository.url}`, `Topics: ${repository.topics.join(', ')}`, `Local tags: ${repository.personal.tags.join(', ')}`,
    `README status: ${repository.readmeStatus}`, '', '## Official description', repository.description,
    '', '## README', repository.readmeContainsPrivate ? '' : repository.readme, '', '## AI summary', summary,
    ...(summary ? [`AI source version: ${repository.enrichment?.sourceVersion}`, `AI sources: ${repository.enrichment?.sources.join(', ')}`] : []), ''].join('\n');
}

export function regenerateMaterials(store: Store, directory: string): ExportResult {
  try {
    return store.transaction(() => {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const repositories = store.getRepositories().filter((repository) => repository.isStarred && !repository.isPrivate && repository.accessStatus === 'accessible');
      const allowedFiles = new Set(repositories.map((repository) => materialFilename(repository.id)));
      for (const filename of readdirSync(directory)) {
        if (!allowedFiles.has(filename)) rmSync(join(directory, filename), { recursive: true, force: true });
      }
      for (const repository of repositories) {
        const path = join(directory, materialFilename(repository.id));
        writeFileSync(`${path}.tmp`, renderMaterial(repository), { mode: 0o600 });
        renameSync(`${path}.tmp`, path);
      }
      store.setSetting('exportError', '');
      return { exported: repositories.length, error: null };
    });
  } catch {
    const error = 'Material export failed. Check the local directory permissions and rebuild materials.';
    store.setSetting('exportError', error);
    return { exported: 0, error };
  }
}
