import { useCallback, useEffect, useRef, useState } from "react";
import {
  getErrorMessage,
  request,
  writeRequest,
  type Bootstrap,
} from "./api.js";
import { refreshProjectMaterials } from "./material-refresh.js";
import { shouldAutoSynchronize } from "./sync-progress.js";

const REFRESH_INTERVAL_MS = 2500;
export function useWorkbench() {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const started = useRef(false);
  const refresh = useCallback(async () => {
    try {
      setData(await request<Bootstrap>("/api/bootstrap"));
      setError("");
    } catch (cause) {
      setError(getErrorMessage(cause));
    }
  }, []);
  const synchronize = useCallback(
    async (session: string) => {
      started.current = true;
      try {
        await writeRequest("/api/sync", session, {});
        await refresh();
      } catch (cause) {
        setError(getErrorMessage(cause));
      }
    },
    [refresh],
  );
  const refreshMaterials = useCallback(async (session: string) => {
    try {
      await refreshProjectMaterials(session);
      await refresh();
    } catch (cause) {
      setError(getErrorMessage(cause));
    }
  }, [refresh]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!shouldAutoSynchronize(data, started.current)) return;
    if (!data) return;
    started.current = true;
    void synchronize(data.session);
  }, [data, synchronize]);
  useEffect(() => {
    const focus = () => {
      void refresh();
      setRevision((value) => value + 1);
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [refresh]);
  useEffect(() => {
    if (data?.sync?.state !== "running" && !(data?.sync?.state === "complete" && data?.sync?.readmeState === "pending")) return;
    const timer = window.setInterval(() => {
      void refresh();
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [data?.sync?.state, data?.sync?.readmeState, refresh]);
  return {
    data,
    error,
    revision: `${revision}:${data?.sync?.finishedAt ?? ""}:${data?.sync?.readmeState ?? ""}:${data?.sync?.readmeProgress.completed ?? 0}:${data?.sync?.readmeProgress.failed ?? 0}`,
    refresh,
    synchronize,
    refreshMaterials,
  };
}
export function useResource<T>(url: string, revision: string) {
  const [lastSuccess, setLastSuccess] = useState<{ data: T; url: string } | null>(null);
  const [settled, setSettled] = useState<{ url: string; revision: string; error: string } | null>(null);
  const latest = settled?.url === url && settled.revision === revision ? settled : null;
  useEffect(() => {
    const controller = new AbortController();
    request<T>(url, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setLastSuccess({ data: result, url });
        setSettled({ url, revision, error: "" });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({ url, revision, error: getErrorMessage(cause) });
      });
    return () => controller.abort();
  }, [url, revision]);
  return {
    data: lastSuccess?.data ?? null,
    dataUrl: lastSuccess?.url,
    error: latest?.error ?? "",
    loading: !latest,
  };
}
