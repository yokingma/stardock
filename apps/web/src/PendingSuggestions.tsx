import { ErrorAlert } from "./ErrorAlert.js";
import type { GitHubList, Suggestion, SuggestionChange } from "@gh-stars/core";
import { useState } from "react";
import type { CleanupRepository } from "./CleanupPreview.js";
import { Button } from "./components/ui/button.js";
import { SuggestionApplyDialog } from "./SuggestionApplyDialog.js";
import { SuggestionCard } from "./SuggestionCard.js";
import { SuggestionReceipts, SuppressedSuggestions } from "./SuggestionResults.js";
import { useSuggestionReview } from "./use-suggestion-review.js";

export { sourceLabels } from "./suggestion-review.js";

export function PendingSuggestions({
  repository,
  revision,
  lists,
  session,
  onApplied,
}: {
  repository: CleanupRepository;
  revision: string;
  lists: GitHubList[];
  session: string;
  onApplied: () => void;
}) {
  const review = useSuggestionReview({ id: repository.id, revision, session, onApplied });
  const [dialogOpen, setDialogOpen] = useState(false);
  const suggestions = review.data?.items ?? [];

  return (
    <section
      className="space-y-4"
      aria-labelledby="suggestions-heading"
      aria-busy={review.loading || review.suppressed.loading}
    >
      <header className="space-y-1">
        <h3 id="suggestions-heading" className="text-sm font-semibold text-foreground">
          待审建议
        </h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Agent 的建议尚未应用。查看逐项预览并确认后，才会修改 GitHub 分类、本地资料或取消 Star。
        </p>
      </header>

      {review.error && <ErrorAlert className="text-sm text-destructive">{review.error}</ErrorAlert>}
      {!review.data && !review.error && (
        <p role="status" className="text-sm text-muted-foreground">正在读取建议…</p>
      )}
      {review.data && suggestions.length === 0 && (
        <p className="rounded-md border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
          暂无待审建议
        </p>
      )}
      {suggestions.length > 0 && (
        <SuggestionSelection
          suggestions={suggestions}
          drafts={review.drafts}
          selected={review.selected}
          lists={lists}
          onDraftChange={review.updateDraft}
          onSelectionChange={review.selectSuggestion}
          onSuppress={(suggestion) => void review.setSuppressed(suggestion, true)}
          onPreview={() => { review.clearApplicationError(); setDialogOpen(true); }}
          canPreview={review.selectedSuggestions.length > 0}
          selectedCount={review.selectedSuggestions.length}
        />
      )}

      <p className="min-h-5 text-xs leading-relaxed text-muted-foreground" role="status">
        {review.message}
      </p>
      <SuggestionReceipts receipts={review.receipts} />
      {review.suppressed.error && (
        <ErrorAlert className="text-sm text-destructive">{review.suppressed.error}</ErrorAlert>
      )}
      <SuppressedSuggestions
        suggestions={review.suppressed.data?.items ?? []}
        lists={lists}
        onRestore={(suggestion) => void review.setSuppressed(suggestion, false)}
      />
      <SuggestionApplyDialog
        suggestions={review.selectedSuggestions}
        repository={repository}
        drafts={review.drafts}
        lists={lists}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        error={review.applicationError}
        loading={review.applying}
        onApply={review.applySelected}
      />
    </section>
  );
}

function SuggestionSelection({
  suggestions,
  drafts,
  selected,
  lists,
  onDraftChange,
  onSelectionChange,
  onSuppress,
  onPreview,
  canPreview,
  selectedCount,
}: {
  suggestions: Suggestion[];
  drafts: Record<string, SuggestionChange>;
  selected: string[];
  lists: GitHubList[];
  onDraftChange: (suggestion: Suggestion, change: SuggestionChange) => void;
  onSelectionChange: (id: string, shouldSelect: boolean) => void;
  onSuppress: (suggestion: Suggestion) => void;
  onPreview: () => void;
  canPreview: boolean;
  selectedCount: number;
}) {
  return (
    <>
      <ul role="list" aria-label="待审整理建议" className="m-0 list-none space-y-3 p-0">
        {suggestions.map((suggestion) => (
          <SuggestionCard
            key={suggestion.id}
            suggestion={suggestion}
            change={drafts[suggestion.id] ?? suggestion.change}
            lists={lists}
            selected={selected.includes(suggestion.id)}
            onSelectedChange={(checked) => onSelectionChange(suggestion.id, checked)}
            onChange={(change) => onDraftChange(suggestion, change)}
            onSuppress={() => onSuppress(suggestion)}
          />
        ))}
      </ul>
      <Button type="button" variant="outline" disabled={!canPreview} onClick={onPreview}>
        预览并应用已选建议（{selectedCount}）
      </Button>
    </>
  );
}
