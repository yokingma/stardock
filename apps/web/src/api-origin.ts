const LOOPBACK_HOST = "127.0.0.1";
const DEFAULT_API_PORT = 4318;

export function resolveApiOrigin(
  configuredPort: string | undefined,
  runtimeOrigin: string | null,
): string {
  if (configuredPort) return `http://${LOOPBACK_HOST}:${configuredPort}`;
  if (runtimeOrigin) {
    const runtime = new URL(runtimeOrigin);
    if (runtime.protocol === "http:" && runtime.hostname === LOOPBACK_HOST) {
      return runtime.origin;
    }
  }
  return `http://${LOOPBACK_HOST}:${DEFAULT_API_PORT}`;
}

export function parseRuntimeOrigin(value: string | null): string | null {
  if (!value) return null;
  try {
    const runtime = new URL(value);
    return runtime.protocol === "http:" && runtime.hostname === LOOPBACK_HOST
      ? runtime.origin
      : null;
  } catch {
    return null;
  }
}

export function usableRuntimeOrigin(
  owner: unknown,
  isAlive: (pid: number) => boolean,
): string | null {
  if (!owner || typeof owner !== "object" || !("pid" in owner) || !("origin" in owner)) return null;
  const record = owner as { pid?: unknown; origin?: unknown };
  if (typeof record.pid !== "number" || !Number.isInteger(record.pid) || record.pid < 1 || typeof record.origin !== "string") return null;
  const origin = parseRuntimeOrigin(record.origin);
  return origin && isAlive(record.pid) ? origin : null;
}
