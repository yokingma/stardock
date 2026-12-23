import { ErrorAlert } from "./ErrorAlert.js";
import { ConfirmationDialog } from "./ConfirmationDialog.js";
import type { GitHubList, Suggestion, SuggestionChange } from "@gh-stars/core";
import { CLEANUP_RETENTION_NOTICE, CleanupRepositoryPreview, type CleanupRepository } from "./CleanupPreview.js";
import { describeChange, SUGGESTION_TYPE_LABELS } from "./suggestion-review.js";

interface Props {
  suggestions: Suggestion[];
  repository: CleanupRepository;
  drafts: Record<string, SuggestionChange>;
  lists: GitHubList[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  error: string;
  loading: boolean;
  onApply: () => Promise<boolean>;
}

export function SuggestionApplyDialog({
  suggestions,
  repository,
  drafts,
  lists,
  open,
  onOpenChange,
  error,
  loading,
  onApply,
}: Props) {
  const includesCleanup = suggestions.some((suggestion) => suggestion.change.type === "cleanup");
  return (
    <ConfirmationDialog open={open} onOpenChange={onOpenChange} title="确认应用建议" description="将按以下预览逐项处理所选建议。远端变化时会单独显示冲突结果。" destructive={includesCleanup} disabled={suggestions.length === 0} loading={loading} loadingMessage="正在逐项应用建议…" onConfirm={() => { void onApply().then(applied => { if (applied) onOpenChange(false); }); }}>
        {includesCleanup && <p className="mb-4 rounded-md bg-muted px-3 py-2 text-sm leading-relaxed">{CLEANUP_RETENTION_NOTICE}</p>}
        <ul role="list" aria-label="本次应用预览" className="m-0 list-none space-y-3 p-0">
          {suggestions.map((suggestion) => (
            <PreviewItem
              key={suggestion.id}
              suggestion={suggestion}
              change={drafts[suggestion.id] ?? suggestion.change}
              lists={lists}
              repository={repository}
            />
          ))}
        </ul>
        {error && <ErrorAlert className="mt-4 text-sm leading-relaxed text-destructive">{error}</ErrorAlert>}
    </ConfirmationDialog>
  );
}

function PreviewItem({
  suggestion,
  change,
  lists,
  repository,
}: {
  suggestion: Suggestion;
  change: SuggestionChange;
  lists: GitHubList[];
  repository: CleanupRepository;
}) {
  return (
    <li className="rounded-md border border-border bg-muted/50 p-3 text-sm">
      <p className="font-semibold">{SUGGESTION_TYPE_LABELS[suggestion.change.type]}</p>
      {change.type === "cleanup" && <div className="mt-2"><CleanupRepositoryPreview repository={repository} /></div>}
      <p className="mt-1 leading-relaxed [overflow-wrap:anywhere]">
        {describeChange(change, lists)}
      </p>
    </li>
  );
}
