import { useState } from "react";
import { Button } from "./components/ui/button.js";
import { FullscreenButton } from "./FullscreenButton.js";
import { SyncDetails } from "./SyncDetails.js";
import type { Bootstrap } from "./api.js";
import { AiMaterialStatus } from "./AiMaterialStatus.js";
import { ConfirmationDialog } from "./ConfirmationDialog.js";

export const SYNC_CONFIRMATION_COPY = {
  sync: {
    title: "确认同步 GitHub",
    description: "这会只读获取 GitHub 收藏状态，并更新本机的同步快照。",
    confirmLabel: "开始同步",
    points: [
      "快照会读取 Stars、分类、分类归属和项目元数据。",
      "快照完成后，只为新增、变化、缺失、待处理或失败的项目补充 README。",
      "不会修改 GitHub 上的 Star、分类或分类归属，已有缓存仍可浏览。",
    ],
  },
  materials: {
    title: "确认刷新待补充资料",
    description: "这会按默认范围补充或重试当前需要处理的 README。",
    confirmLabel: "开始刷新",
    points: [
      "处理新增、变化、缺失、待处理或失败的 README。",
      "不会刷新 Stars、分类或分类归属，也不会强制重新获取全部 README。",
      "已有资料会保留并可继续浏览。",
    ],
  },
} as const;

type SyncConfirmationAction = keyof typeof SYNC_CONFIRMATION_COPY;

interface Props {
  data: Bootstrap | null;
  error: string;
  onSync: () => void;
  onRefreshMaterials: () => void;
}

export function SyncHeader({ data, error, onSync, onRefreshMaterials }: Props) {
  const [confirmation, setConfirmation] = useState<SyncConfirmationAction | null>(null);
  const sync = data?.sync;
  const running = sync?.state === "running";
  const canRefreshMaterials = sync?.state === "complete" && sync.readmeState !== "pending";
  const confirmationCopy = SYNC_CONFIRMATION_COPY[confirmation ?? "sync"];
  const confirmAction = () => {
    if (!confirmation) return;
    setConfirmation(null);
    if (confirmation === "sync") onSync();
    else onRefreshMaterials();
  };
  return (
    <header className="border-b border-border bg-card px-4 py-3 sm:px-6">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 items-center gap-3">
          <img src="/brand/logo.png" alt="" className="size-8 shrink-0 rounded-md object-cover" />
          <h1 className="m-0 text-lg font-semibold tracking-tight">Star 工作台</h1>
          <span className="hidden border-l border-border pl-3 text-xs text-muted-foreground sm:inline">{data?.account?.login || "本机收藏"}</span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <AiMaterialStatus count={data?.agentMaterialStatus.needsEnrichment ?? null} />
          <FullscreenButton />
          <Button type="button" onClick={() => setConfirmation("sync")} disabled={!data || sync?.state === "running"}>{sync?.state === "interrupted" || sync?.state === "failed" ? "重新开始同步" : running ? "同步中" : "同步 GitHub"}</Button>
          {canRefreshMaterials && <Button type="button" variant="outline" onClick={() => setConfirmation("materials")}>刷新待补充资料</Button>}
        </div>
      </div>
      <SyncDetails data={data} error={error} />
      <ConfirmationDialog
        open={confirmation !== null}
        onOpenChange={(open) => { if (!open) setConfirmation(null); }}
        title={confirmationCopy.title}
        description={confirmationCopy.description}
        confirmLabel={confirmationCopy.confirmLabel}
        onConfirm={confirmAction}
      >
        <ul className="m-0 grid list-disc gap-2 ps-5 text-sm leading-relaxed text-muted-foreground">
          {confirmationCopy.points.map((point) => <li key={point}>{point}</li>)}
        </ul>
        {confirmation === "sync" && (sync?.state === "interrupted" || sync?.state === "failed") && <p className="m-0 rounded-md bg-muted px-3 py-2 text-sm leading-relaxed">上次快照未完成。本次会从头重新获取完整快照。</p>}
      </ConfirmationDialog>
    </header>
  );
}
