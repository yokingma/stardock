import { describe, expect, it } from "vitest";
import { searchRepositories, type Repository } from "./index.js";

const makeRepository = (changes: Partial<Repository> = {}): Repository => ({
  id: "R_1",
  nameWithOwner: "owner/tool",
  url: "https://github.com/owner/tool",
  description: "Convert documents",
  topics: ["pdf"],
  language: "TypeScript",
  isPrivate: false,
  isArchived: false,
  pushedAt: null,
  updatedAt: "2026-01-01",
  starredAt: "2026-01-01",
  isStarred: true,
  accessStatus: "accessible",
  readme: "OCR scanned pages",
  readmeStatus: "available",
  readmeContainsPrivate: false,
  sourceVersion: "v1",
  personal: { note: "报销文档", tags: ["试用"] },
  enrichment: {
    summary: "Local extraction",
    sources: ["README"],
    sourceVersion: "v1",
    containsPrivate: false,
  },
  listIds: ["L_1"],
  ...changes,
});

describe("local keyword search", () => {
  it("matches terms across seven fields, ignores case, ranks names first and returns a repository once", () => {
    const items = [
      makeRepository(),
      makeRepository({
        id: "R_2",
        nameWithOwner: "owner/PDF-reader",
        starredAt: "2025-01-01",
        readme: "OCR OCR",
      }),
      makeRepository({ id: "R_3", readme: "Text only", topics: [] }),
    ];
    const result = searchRepositories(items, { query: " PDF  oCr " });
    expect(result.items.map((item) => item.id)).toEqual(["R_2", "R_1"]);
    expect(result.items[1].matches.map((match) => match.field)).toContain(
      "topics",
    );
    for (const query of [
      "Convert",
      "scanned",
      "试用",
      "报销",
      "extraction",
      "TOO",
    ])
      expect(searchRepositories([items[0]], { query }).total).toBe(1);
    expect(searchRepositories(items, { query: "absent" }).total).toBe(0);
  });
  it("uses English and Chinese commas as separators and matches any query term", () => {
    const items = [
      makeRepository({
        id: "both",
        description: "Extract PDF pages",
        topics: ["ocr"],
        readme: "Scanned pages",
      }),
      makeRepository({
        id: "one",
        description: "Extract PDF pages",
        topics: [],
        readme: "Scanned pages",
      }),
      makeRepository({
        id: "ocrOnly",
        description: "Recognize images",
        topics: ["ocr"],
        readme: "Scanned pages",
      }),
    ];

    for (const query of ["PDF oCr", "PDF, oCr", "PDF，OCR"]) {
      const result = searchRepositories(items, { query });
      expect(result.total).toBe(3);
      expect(result.items[0].id).toBe("both");
    }
    expect(searchRepositories(items, { query: ", ，" }).total).toBe(3);
    expect(searchRepositories(items, { query: "absent" }).total).toBe(0);
  });
  it("combines filters, browses current stars by date, and searches cached private notes locally", () => {
    const privateItem = makeRepository({
      id: "private",
      isPrivate: true,
      accessStatus: "unknown",
      readmeStatus: "error",
      starredAt: "2026-02-01",
    });
    const removed = makeRepository({ id: "removed", isStarred: false });
    const unclassified = makeRepository({
      id: "unclassified",
      listIds: [],
      language: "Python",
      personal: { note: "", tags: [] },
    });
    const items = [makeRepository(), privateItem, removed, unclassified];
    expect(searchRepositories(items).items.map((item) => item.id)).toEqual([
      "private",
      "R_1",
      "unclassified",
    ]);
    expect(
      searchRepositories(items, {
        query: "报销",
        listId: "L_1",
        tag: "试用",
        language: "TypeScript",
      }).total,
    ).toBe(2);
    expect(
      searchRepositories(items, { unclassified: true }).items.map(
        (item) => item.id,
      ),
    ).toEqual(["unclassified"]);
    expect(searchRepositories(items, { tag: "missing" }).total).toBe(0);
    expect(
      searchRepositories(items, { offset: 1, limit: 1 }).items.map(
        (item) => item.id,
      ),
    ).toEqual(["R_1"]);
    expect(searchRepositories(items).incomplete).toBe(1);
  });
  it("filters archived and explicitly older projects without treating age alone as a cleanup verdict", () => {
    const items = [
      makeRepository({ id: 'archived', isArchived: true, pushedAt: '2025-01-01' }),
      makeRepository({ id: 'old', pushedAt: '2024-01-01' }),
      makeRepository({ id: 'recent', pushedAt: '2026-01-01' }),
    ];
    expect(searchRepositories(items, { archivedOnly: true }).items.map((item) => item.id)).toEqual(['archived']);
    expect(searchRepositories(items, { inactiveBefore: '2025-01-01' }).items.map((item) => item.id)).toEqual(['old']);
  });
  it("BM25-ranks one- and two-character Chinese substrings while retaining substring matches", () => {
    const items = [
      makeRepository({
        id: "readme-match",
        nameWithOwner: "owner/readme",
        description: "",
        topics: [],
        readme: "中文搜索工具",
        starredAt: "2026-03-01",
      }),
      makeRepository({
        id: "description-match",
        nameWithOwner: "owner/description",
        description: "支持中文搜索",
        topics: [],
        readme: "",
        starredAt: "2025-01-01",
      }),
    ];

    expect(searchRepositories(items, { query: "搜" }).items.map((item) => item.id)).toEqual([
      "description-match",
      "readme-match",
    ]);
    expect(searchRepositories(items, { query: "搜索" }).items.map((item) => item.id)).toEqual([
      "description-match",
      "readme-match",
    ]);
    expect(searchRepositories(items, { query: "搜索工" }).total).toBe(1);
  });
});
