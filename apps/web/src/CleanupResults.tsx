import type { ManagementReceipt } from "@gh-stars/core";

export interface CleanupReceipt {
  id: string;
  name: string;
  status: ManagementReceipt["status"];
  message: string;
}

const STATUS_LABELS: Record<CleanupReceipt["status"], string> = {
  applied: "已取消 Star",
  conflict: "远端冲突",
  failed: "失败",
  unknown: "结果待确认",
};

export function CleanupResults({ receipts }: { receipts: CleanupReceipt[] }) {
  if (receipts.length === 0) return null;
  return (
    <div className="mb-4 rounded-lg border border-border p-3" role="status">
      <p className="mb-2 text-xs font-semibold">取消 Star 处理结果 · 本地资料与备注保留</p>
      <ul role="list" aria-label="取消 Star 处理结果" className="m-0 list-none space-y-2 p-0">
        {receipts.map((receipt) => (
          <li key={receipt.id} className="text-xs leading-relaxed [overflow-wrap:anywhere]">
            <span className="font-mono font-semibold">{receipt.name}</span>
            <span className={receipt.status === "applied" ? "mx-1 text-primary" : "mx-1 text-destructive"}>· {STATUS_LABELS[receipt.status]}</span>
            <span>{receipt.message}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
