import { Disclosure } from "./Disclosure.js";
import type { GitHubList, Suggestion } from "@gh-stars/core";
import { Button } from "./components/ui/button.js";
import {
  describeChange,
  receiptStatusLabel,
  suggestionSourceDetails,
  type SuggestionReceipt,
} from "./suggestion-review.js";

export function SuggestionReceipts({ receipts }: { receipts: SuggestionReceipt[] }) {
  if (receipts.length === 0) return null;
  return (
    <ul role="list" aria-label="建议处理结果" className="m-0 list-none space-y-2 p-0">
      {receipts.map((receipt) => (
        <li key={receipt.id} className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs leading-relaxed">
          <span className="font-semibold">{receipt.label}</span>
          <span className="mx-1 text-muted-foreground">·</span>
          <span className={receipt.status === "applied" ? "text-primary" : "text-destructive"}>
            {receiptStatusLabel(receipt.status)}
          </span>
          <span className="ml-1 [overflow-wrap:anywhere]">{receipt.message}</span>
        </li>
      ))}
    </ul>
  );
}

export function SuppressedSuggestions({
  suggestions,
  lists,
  onRestore,
}: {
  suggestions: Suggestion[];
  lists: GitHubList[];
  onRestore: (suggestion: Suggestion) => void;
}) {
  const classificationSuggestions = suggestions.filter(
    (suggestion) => suggestion.change.type === "classification",
  );
  if (classificationSuggestions.length === 0) return null;

  return (
    <Disclosure className="rounded-md border border-border bg-muted/30 p-3" title={`已设为不再建议（${classificationSuggestions.length}）`}>
      <ul role="list" aria-label="已设为不再建议的分类建议" className="m-0 list-none space-y-3 p-0">
        {classificationSuggestions.map((suggestion) => (
          <li key={suggestion.id} className="border-t border-border pt-3 text-sm">
            <p className="font-medium leading-relaxed [overflow-wrap:anywhere]">
              {describeChange(suggestion.change, lists)}
            </p>
            <p className="mt-2 leading-relaxed [overflow-wrap:anywhere]">{suggestion.reason}</p>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
              {suggestionSourceDetails(suggestion)}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3 min-h-[44px]"
              onClick={() => onRestore(suggestion)}
            >
              恢复建议
            </Button>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
