import type { GitHubList } from "@gh-stars/core";

export interface Filters {
  q: string;
  list: string;
  tag: string;
  language: string;
  unclassified: string;
  archived: string;
  inactiveBefore: string;
}

export const EMPTY_FILTERS: Filters = {
  q: "",
  list: "",
  tag: "",
  language: "",
  unclassified: "",
  archived: "",
  inactiveBefore: "",
};

export const UNCLASSIFIED_SCOPE = "unclassified";
const LIST_SCOPE_PREFIX = "list:";

export function getCategoryScope({ list, unclassified }: Filters): string {
  if (list) return `${LIST_SCOPE_PREFIX}${list}`;
  return unclassified ? UNCLASSIFIED_SCOPE : "";
}

export function withCategoryScope(filters: Filters, scope: string): Filters {
  return {
    ...filters,
    list: scope.startsWith(LIST_SCOPE_PREFIX) ? scope.slice(LIST_SCOPE_PREFIX.length) : "",
    unclassified: scope === UNCLASSIFIED_SCOPE ? "true" : "",
  };
}

export function getActiveFilters(filters: Filters, lists: readonly Pick<GitHubList, "id" | "name">[]) {
  const { list, unclassified, tag, language, archived, inactiveBefore } = filters;
  const category = lists.find((item) => item.id === list)?.name ?? list;
  const active = [
    { key: "list", label: category && `GitHub 分类：${category}`, without: withCategoryScope(filters, "") },
    { key: "unclassified", label: unclassified && "未分类", without: withCategoryScope(filters, "") },
    { key: "tag", label: tag && `本地标签：${tag}`, without: { ...filters, tag: "" } },
    { key: "language", label: language && `语言：${language}`, without: { ...filters, language: "" } },
    { key: "archived", label: archived && "仅归档项目", without: { ...filters, archived: "" } },
    { key: "inactiveBefore", label: inactiveBefore && `更新早于 ${inactiveBefore}`, without: { ...filters, inactiveBefore: "" } },
  ];
  return active.filter((filter) => Boolean(filter.label));
}
