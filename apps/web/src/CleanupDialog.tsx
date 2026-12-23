import { ErrorAlert } from "./ErrorAlert.js";
import { ConfirmationDialog } from "./ConfirmationDialog.js";
import { CLEANUP_RETENTION_NOTICE, CleanupRepositoryPreview, type CleanupRepository } from "./CleanupPreview.js";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repositories: CleanupRepository[];
  error: string;
  applying: boolean;
  onConfirm: () => Promise<void>;
}

export function CleanupDialog({ open, onOpenChange, repositories, error, applying, onConfirm }: Props) {
  return (
    <ConfirmationDialog open={open} onOpenChange={onOpenChange} title="确认取消 Star" description={CLEANUP_RETENTION_NOTICE} destructive onConfirm={() => void onConfirm()} disabled={applying || repositories.length === 0} confirmLabel={applying ? "正在取消 Star…" : "确认取消 Star"}>
        <p className="mt-2 text-sm leading-relaxed">将逐项核对以下 {repositories.length} 个项目，并分别显示处理结果。</p>
        <ul role="list" aria-label="取消 Star 预览" className="m-0 mt-4 list-none space-y-2 p-0">
          {repositories.map((repository) => <li key={repository.id}><CleanupRepositoryPreview repository={repository} /></li>)}
        </ul>
        {error && <ErrorAlert className="mt-4 text-sm leading-relaxed text-destructive">{error}</ErrorAlert>}
    </ConfirmationDialog>
  );
}
