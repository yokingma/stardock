import { Label } from "./components/ui/Label.js";
import { CheckboxField } from "./CheckboxField.js";
import type { GitHubList, SuggestionChange } from "@gh-stars/core";
import { useState } from "react";
import { Input } from "./components/ui/input.js";
import { Textarea } from "./components/ui/textarea.js";

export function SuggestionEditor({
  change,
  lists,
  onChange,
}: {
  change: SuggestionChange;
  lists: GitHubList[];
  onChange: (change: SuggestionChange) => void;
}) {
  if (change.type === "classification") {
    return <ClassificationEditor change={change} lists={lists} onChange={onChange} />;
  }
  if (change.type === "tags") return <TagSuggestionEditor change={change} onChange={onChange} />;
  if (change.type === "rule") return <RuleEditor change={change} onChange={onChange} />;
  if (change.type === "new-list") return <NewListEditor change={change} onChange={onChange} />;
  return <CleanupHint />;
}

function ClassificationEditor({
  change,
  lists,
  onChange,
}: {
  change: Extract<SuggestionChange, { type: "classification" }>;
  lists: GitHubList[];
  onChange: (change: SuggestionChange) => void;
}) {
  return (
    <fieldset className="mt-4 space-y-2 rounded-md border border-border bg-muted/30 p-3 text-sm">
      <legend className="px-1 text-xs font-semibold">审核分类归属</legend>
      <p className="text-xs leading-relaxed text-muted-foreground">
        勾选项目应归属的 GitHub 分类；清空表示移出所有分类。
      </p>
      {lists.map((list) => (
        <CheckboxField key={list.id} checked={change.afterListIds.includes(list.id)} onCheckedChange={checked => onChange({ ...change, afterListIds: checked ? [...change.afterListIds, list.id] : change.afterListIds.filter(id => id !== list.id) })}>
          {list.name}{list.isPrivate ? " · 私有" : ""}
        </CheckboxField>
      ))}
      <CheckboxField className="text-muted-foreground" checked={change.uncertain} onCheckedChange={checked => onChange({ ...change, uncertain: checked })}>标记为待判断</CheckboxField>
    </fieldset>
  );
}

function RuleEditor({
  change,
  onChange,
}: {
  change: Extract<SuggestionChange, { type: "rule" }>;
  onChange: (change: SuggestionChange) => void;
}) {
  return (
    <Label className="mt-4 flex flex-col gap-2 text-xs font-medium">
      审核分类规则
      <Textarea
        rows={3}
        maxLength={6000}
        value={change.afterRule}
        className="resize-y text-[16px]"
        onChange={(event) => onChange({ ...change, afterRule: event.target.value })}
      />
    </Label>
  );
}

function NewListEditor({
  change,
  onChange,
}: {
  change: Extract<SuggestionChange, { type: "new-list" }>;
  onChange: (change: SuggestionChange) => void;
}) {
  return (
    <fieldset className="mt-4 space-y-3 rounded-md border border-border bg-muted/30 p-3 text-xs">
      <legend className="px-1 font-semibold">审核新分类</legend>
      <Label className="flex flex-col gap-1.5">
        名称
        <Input
          className="text-[16px]"
          value={change.name}
          maxLength={100}
          onChange={(event) => onChange({ ...change, name: event.target.value })}
        />
      </Label>
      <Label className="flex flex-col gap-1.5">
        描述
        <Input
          className="text-[16px]"
          value={change.description}
          maxLength={2000}
          onChange={(event) => onChange({ ...change, description: event.target.value })}
        />
      </Label>
      <CheckboxField checked={change.isPrivate} onCheckedChange={checked => onChange({ ...change, isPrivate: checked })}>私有分类</CheckboxField>
    </fieldset>
  );
}

function TagSuggestionEditor({
  change,
  onChange,
}: {
  change: Extract<SuggestionChange, { type: "tags" }>;
  onChange: (change: SuggestionChange) => void;
}) {
  const [text, setText] = useState(change.afterTags.join(", "));
  return (
    <Label className="mt-4 flex flex-col gap-2 text-xs font-medium">
      审核本地标签（用逗号分隔）
      <Input
        className="text-[16px]"
        value={text}
        onChange={(event) => {
          const value = event.target.value;
          setText(value);
          onChange({
            ...change,
            afterTags: [...new Set(value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))],
          });
        }}
      />
    </Label>
  );
}

function CleanupHint() {
  return (
    <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
      清理建议会在确认预览中再次核对，不能编辑。
    </p>
  );
}
