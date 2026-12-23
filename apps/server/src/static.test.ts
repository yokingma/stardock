import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { mountStatic } from "./static.js";
it("serves root and built assets from a stable absolute directory without exposing neighboring data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "gh-stars-static-"));
  try {
    const web = join(directory, "web");
    mkdirSync(join(web, "assets"), { recursive: true });
    mkdirSync(join(web, "brand"), { recursive: true });
    writeFileSync(join(web, "index.html"), "<h1>Workbench</h1>");
    writeFileSync(join(web, "assets", "app.js"), "window.workbench=true;");
    writeFileSync(join(web, "brand", "logo.png"), "logo-bytes");
    writeFileSync(join(directory, "private.txt"), "must not be served");
    const app = new Hono();
    mountStatic(app, web);
    expect((await app.request("http://localhost/")).status).toBe(200);
    expect(
      await (await app.request("http://localhost/assets/app.js")).text(),
    ).toBe("window.workbench=true;");
    expect(
      await (await app.request("http://localhost/brand/logo.png")).text(),
    ).toBe("logo-bytes");
    expect((await app.request("http://localhost/private.txt")).status).toBe(
      404,
    );
    expect(
      (await app.request("http://localhost/assets/../private.txt")).status,
    ).toBe(404);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
