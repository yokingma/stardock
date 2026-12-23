import { CheckboxField } from "./CheckboxField.js";
import { Badge } from "./components/ui/Badge.js";
import { Card } from "./components/ui/Card.js";
import type { GitHubList, Suggestion, SuggestionChange } from "@gh-stars/core";
import { Button } from "./components/ui/button.js";
import { SuggestionEditor } from "./SuggestionEditor.js";
import {
  describeChange,
  isPendingJudgement,
  SUGGESTION_TYPE_LABELS,
  suggestionSourceDetails,
} from "./suggestion-review.js";

interface Props {
  suggestion: Suggestion;
  change: SuggestionChange;
  lists: GitHubList[];
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
  onChange: (change: SuggestionChange) => void;
  onSuppress: () => void;
}

export function SuggestionCard({
  suggestion,
  change,
  lists,
  selected,
  onSelectedChange,
  onChange,
  onSuppress,
}: Props) {
  const pending = isPendingJudgement(change);
  return (
    <li className="min-w-0"><Card className="gap-0 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <CheckboxField checked={selected} disabled={pending} onCheckedChange={onSelectedChange} className="font-medium">
          {pending ? "待判断，暂不应用" : "选择此建议"}
        </CheckboxField>
        <Badge variant="secondary">
          {SUGGESTION_TYPE_LABELS[suggestion.change.type]}
        </Badge>
      </div>

      <p className="mt-3 text-sm font-medium leading-relaxed [overflow-wrap:anywhere]">
        {describeChange(change, lists)}
      </p>
      <SuggestionEditor change={change} lists={lists} onChange={onChange} />
      {pending && (
        <p className="mt-2 text-xs font-medium leading-relaxed text-muted-foreground">
          待判断建议会保留在列表中，不会加入本次应用。
        </p>
      )}
      <div className="mt-3 rounded-md bg-muted/60 px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
        <span className="font-medium">建议理由：</span>{suggestion.reason}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
        {suggestionSourceDetails(suggestion)}
      </p>
      {suggestion.change.type === "classification" && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-2 min-h-[44px] px-2 text-muted-foreground"
          onClick={onSuppress}
        >
          不再建议此调整
        </Button>
      )}
    </Card></li>
  );
}
