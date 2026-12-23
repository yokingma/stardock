import { Card } from "./components/ui/Card.js";
import type { Repository } from "@gh-stars/core";

export type CleanupRepository = Pick<Repository, "id" | "nameWithOwner" | "isArchived" | "updatedAt">;

export const CLEANUP_RETENTION_NOTICE = "取消 Star 只会取消 GitHub 收藏，本地资料和个人备注会保留。";

export function CleanupRepositoryPreview({ repository }: { repository: CleanupRepository }) {
  return (
    <Card className="min-w-0 gap-0 rounded-md bg-muted/50 p-3 shadow-none">
      <p className="font-mono text-sm font-semibold [overflow-wrap:anywhere]">{repository.nameWithOwner}</p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
        {repository.isArchived ? "已归档" : "未归档"} · {repository.updatedAt ? `更新于 ${repository.updatedAt}` : "更新时间未知"}
      </p>
    </Card>
  );
}
