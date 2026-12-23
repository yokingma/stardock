import type { GitHubList, Suggestion, SuggestionChange } from "@gh-stars/core";

export const SUGGESTION_TYPE_LABELS: Record<SuggestionChange["type"], string> = {
  classification: "分类归属",
  tags: "本地标签",
  cleanup: "清理候选",
  "new-list": "新建分类",
  rule: "分类规则",
};

const RECEIPT_STATUS_LABELS: Record<string, string> = {
  applied: "已应用",
  rejected: "需重新审核",
  conflict: "远端冲突",
  failed: "失败",
  unknown: "结果待确认",
};

export interface SuggestionReceipt {
  id: string;
  status: string;
  message: string;
  label: string;
}

export function sourceLabels(sources: string[]): string {
  const labels: Record<string, string> = {
    description: "官方介绍",
    topics: "Topics",
    readme: "README",
    note: "个人备注",
  };
  return sources.map((source) => labels[source] ?? source).join("、");
}

export function describeChange(change: SuggestionChange, lists: GitHubList[]): string {
  const names = (ids: string[]) =>
    ids.map((id) => lists.find((list) => list.id === id)?.name ?? id).join(" / ") || "无";
  switch (change.type) {
    case "classification":
      return `${names(change.beforeListIds)} → ${names(change.afterListIds)}${change.uncertain ? " · 待判断" : ""}`;
    case "tags":
      return `${change.beforeTags.join("、") || "无"} → ${change.afterTags.join("、") || "无"}`;
    case "cleanup":
      return "建议取消 Star，尚未执行";
    case "new-list":
      return `${change.name}（${change.isPrivate ? "私有" : "公开"}）${change.description ? ` · ${change.description}` : ""}`;
    case "rule":
      return `${names([change.listId])}：${change.beforeRule || "无规则"} → ${change.afterRule || "无规则"}`;
  }
}

export function suggestionSourceDetails(suggestion: Suggestion): string {
  const sources = sourceLabels(suggestion.sources) || "未记录";
  const details = [`依据：${sources}`, `来源版本 ${suggestion.sourceVersion.slice(0, 10)}`];
  if (suggestion.containsPrivate) details.push("含私有材料");
  if (suggestion.containsNotes) details.push("含个人备注");
  return details.join(" · ");
}

export function receiptStatusLabel(status: string): string {
  return RECEIPT_STATUS_LABELS[status] ?? status;
}

export function isPendingJudgement(change: SuggestionChange): boolean {
  return change.type === "classification" && change.uncertain;
}
