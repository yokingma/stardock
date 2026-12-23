import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS, getActiveFilters, getCategoryScope, withCategoryScope } from "./search-filters.js";

describe("workbench filter selection", () => {
  it("switches between a GitHub category and unclassified without combining them", () => {
    const filters = { ...EMPTY_FILTERS, q: "canvas", language: "TypeScript", unclassified: "true" };
    const categorized = withCategoryScope(filters, getCategoryScope({ ...EMPTY_FILTERS, list: "unclassified" }));
    expect(categorized).toEqual({ ...filters, list: "unclassified", unclassified: "" });
    expect(withCategoryScope(categorized, getCategoryScope(filters))).toEqual(filters);
    expect(withCategoryScope(categorized, getCategoryScope(EMPTY_FILTERS))).toEqual({
      ...filters, unclassified: "",
    });
  });

  it("labels applied conditions and removes only the chosen condition", () => {
    const filters = { ...EMPTY_FILTERS, q: "canvas", list: "42", tag: "图形", language: "TypeScript" };
    const active = getActiveFilters(filters, [{ id: "42", name: "设计系统" }]);
    expect(active.map((filter) => filter.label)).toEqual([
      "GitHub 分类：设计系统", "本地标签：图形", "语言：TypeScript",
    ]);
    expect(active[0]?.without).toEqual({ ...filters, list: "" });
    expect(active[1]?.without).toEqual({ ...filters, tag: "" });
  });
});
