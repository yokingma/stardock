import { expect, it } from "vitest";
import { parseRuntimeOrigin, resolveApiOrigin, usableRuntimeOrigin } from "./api-origin.js";

it("uses an explicit development port before the registered backend origin", () => {
  expect(resolveApiOrigin("4321", "http://127.0.0.1:57998")).toBe(
    "http://127.0.0.1:4321",
  );
});

it("ignores a runtime origin whose owner process is no longer alive", () => {
  const owner = { pid: 42, origin: "http://127.0.0.1:57998" };
  expect(usableRuntimeOrigin(owner, () => false)).toBeNull();
  expect(usableRuntimeOrigin(owner, (pid) => pid === 42)).toBe("http://127.0.0.1:57998");
});

it("uses the registered loopback backend when no port is configured", () => {
  expect(resolveApiOrigin(undefined, "http://127.0.0.1:57998")).toBe(
    "http://127.0.0.1:57998",
  );
});

it("falls back to the default development port without a valid runtime", () => {
  expect(resolveApiOrigin(undefined, null)).toBe("http://127.0.0.1:4318");
  expect(resolveApiOrigin(undefined, parseRuntimeOrigin("https://example.com"))).toBe("http://127.0.0.1:4318");
});
