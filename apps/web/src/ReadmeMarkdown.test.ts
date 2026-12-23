import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import ReadmeMarkdown from "./ReadmeMarkdown.js";

const render = (markdown: string) => renderToStaticMarkup(createElement(ReadmeMarkdown, {
  markdown, repositoryUrl: "https://github.com/owner/tool",
}));

it("renders readable GitHub Markdown instead of source text", () => {
  const html = render("# Getting started\n\n**Install** `tool`\n\n```sh\npnpm install\n```\n\n| Name | Status |\n| --- | --- |\n| tool | ready |\n\n- [x] done\n- [ ] todo\n\n~~old~~");
  expect(html).toContain("<h1>Getting started</h1>");
  expect(html).toContain("<strong>Install</strong>");
  expect(html).toContain("<code>tool</code>");
  expect(html).toContain('<pre><code class="language-sh">');
  expect(html).toContain("<table>");
  expect(html).toContain('type="checkbox"');
  expect(html).toContain("<del>old</del>");
});

it("preserves safe README HTML while removing executable content and unsafe URLs", () => {
  const html = render('<details><summary>More</summary><b>Details</b></details>\n\n<script>alert(1)</script><iframe src="https://evil.example"></iframe><img src="https://example.com/badge.png" onerror="alert(1)">\n\n[unsafe](javascript:alert) [data](data:text/html,bad)');
  expect(html).toContain("<details><summary>More</summary><b>Details</b></details>");
  expect(html).not.toMatch(/<script|<iframe|onerror|javascript:|data:text/);
  expect(html).toContain('src="https://example.com/badge.png"');
});

it("resolves repository files and images away from local workbench routes", () => {
  const html = render('[Guide](./docs/guide.md) ![Preview](./images/preview.png) [Section](#usage) [Web](https://example.com)');
  expect(html).toContain('href="https://github.com/owner/tool/blob/HEAD/docs/guide.md"');
  expect(html).toContain('src="https://raw.githubusercontent.com/owner/tool/HEAD/images/preview.png"');
  expect(html).toContain('href="https://github.com/owner/tool#usage"');
  expect(html).toContain('href="https://example.com"');
  expect(html).toContain('rel="noreferrer"');
});

it("keeps GitHub site-relative paths on GitHub for links and images", () => {
  const html = render('[Issue](/owner/tool/issues/1) ![Asset](/user-attachments/assets/image.png)');
  expect(html).toContain('href="https://github.com/owner/tool/issues/1"');
  expect(html).toContain('src="https://github.com/user-attachments/assets/image.png"');
});
