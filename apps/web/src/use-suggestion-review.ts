import type { Suggestion, SuggestionChange } from "@gh-stars/core";
import { useEffect, useState } from "react";
import { getErrorMessage, writeRequest } from "./api.js";
import { isPendingJudgement, SUGGESTION_TYPE_LABELS, type SuggestionReceipt } from "./suggestion-review.js";
import { useResource } from "./use-workbench.js";

interface Options {
  id: string;
  revision: string;
  session: string;
  onApplied: () => void;
}

export function useSuggestionReview({ id, revision, session, onApplied }: Options) {
  const pending = useResource<{ items: Suggestion[] }>(
    `/api/suggestions?repository=${encodeURIComponent(id)}`,
    revision,
  );
  const suppressed = useResource<{ items: Suggestion[] }>(
    `/api/suggestions?repository=${encodeURIComponent(id)}&suppressed=true`,
    revision,
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Record<string, SuggestionChange>>({});
  const [message, setMessage] = useState("");
  const [applying, setApplying] = useState(false);
  const [applicationError, setApplicationError] = useState("");
  const [receipts, setReceipts] = useState<SuggestionReceipt[]>([]);

  useEffect(() => {
    if (!pending.data) return;
    const suggestions = pending.data.items;
    setDrafts((current) =>
      Object.fromEntries(
        suggestions.map((suggestion) => [
          suggestion.id,
          current[suggestion.id] ?? suggestion.change,
        ]),
      ),
    );
    setSelected((current) =>
      current.filter((suggestionId) =>
        suggestions.some(
          (suggestion) =>
            suggestion.id === suggestionId && !isPendingJudgement(suggestion.change),
        ),
      ),
    );
  }, [pending.data]);

  const updateDraft = (suggestion: Suggestion, change: SuggestionChange) => {
    setDrafts((current) => ({ ...current, [suggestion.id]: change }));
    if (isPendingJudgement(change)) {
      setSelected((current) => current.filter((id) => id !== suggestion.id));
    }
  };

  const selectSuggestion = (id: string, shouldSelect: boolean) => {
    setSelected((current) => {
      if (!shouldSelect) return current.filter((selectedId) => selectedId !== id);
      if (current.includes(id)) return current;
      return [...current, id];
    });
  };

  const selectedSuggestions = pending.data?.items.filter((suggestion) =>
    selected.includes(suggestion.id) &&
    !isPendingJudgement(drafts[suggestion.id] ?? suggestion.change),
  ) ?? [];

  const applySelected = async (): Promise<boolean> => {
    if (applying || selectedSuggestions.length === 0) return false;
    setApplying(true);
    setApplicationError("");
    setMessage("正在逐项应用建议…");
    setReceipts([]);
    try {
      const result = await writeRequest<{
        receipts: Array<{ id: string; status: string; message: string }>;
      }>(
        "/api/suggestions/apply",
        session,
        {
          items: selectedSuggestions.map((suggestion) => ({
            id: suggestion.id,
            change: drafts[suggestion.id] ?? suggestion.change,
          })),
        },
      );
      const labels = new Map(
        selectedSuggestions.map((suggestion) => [
          suggestion.id,
          SUGGESTION_TYPE_LABELS[suggestion.change.type],
        ]),
      );
      setReceipts(result.receipts.map((receipt) => ({
        ...receipt,
        label: labels.get(receipt.id) ?? receipt.id,
      })));
      setMessage(`已收到 ${result.receipts.length} 项处理结果。`);
      setSelected(result.receipts.filter((receipt) => receipt.status !== "applied").map((receipt) => receipt.id));
      onApplied();
      return true;
    } catch (cause) {
      const error = getErrorMessage(cause);
      setMessage(error);
      setApplicationError(error);
      return false;
    } finally {
      setApplying(false);
    }
  };

  const setSuppressed = async (suggestion: Suggestion, value: boolean) => {
    try {
      await writeRequest(
        `/api/suggestions/${encodeURIComponent(suggestion.id)}/suppress`,
        session,
        { suppressed: value },
      );
      setMessage(value ? "已不再建议这项分类调整。" : "已恢复这项分类建议。");
      onApplied();
    } catch (cause) {
      setMessage(getErrorMessage(cause));
    }
  };

  return {
    ...pending,
    suppressed,
    selected,
    drafts,
    message,
    applying,
    applicationError,
    clearApplicationError: () => setApplicationError(""),
    receipts,
    selectedSuggestions,
    updateDraft,
    selectSuggestion,
    applySelected,
    setSuppressed,
  };
}
