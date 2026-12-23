import type { ManagementReceipt, SearchItem } from "@gh-stars/core";
import { useEffect, useRef, useState } from "react";
import { getErrorMessage, writeRequest } from "./api.js";
import type { CleanupReceipt } from "./CleanupResults.js";

export function useCleanupReview(items: SearchItem[], selectionResetKey: string, session: string, onChanged: () => void) {
  const [ids, setIds] = useState<string[]>([]);
  const [receipts, setReceipts] = useState<CleanupReceipt[]>([]);
  const [error, setError] = useState("");
  const [applying, setApplying] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => setIds([]), [selectionResetKey]);
  const selectedItems = items.filter((item) => ids.includes(item.id));

  const confirm = async () => {
    if (inFlight.current || selectedItems.length === 0) return;
    inFlight.current = true;
    setApplying(true);
    setError("");
    try {
      const result = await writeRequest<{ receipts: ManagementReceipt[] }>("/api/management/apply", session, selectedItems.map((item) => ({ type: "unstar", repositoryId: item.id })));
      const nextReceipts = result.receipts.flatMap((receipt) => {
        if (receipt.operation.type !== "unstar") return [];
        const id = receipt.operation.repositoryId;
        return [{ id, name: selectedItems.find((item) => item.id === id)?.nameWithOwner ?? id, status: receipt.status, message: receipt.message }];
      });
      setReceipts(nextReceipts);
      setIds(nextReceipts.filter((receipt) => receipt.status !== "applied").map((receipt) => receipt.id));
      setDialogOpen(false);
      onChanged();
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      inFlight.current = false;
      setApplying(false);
    }
  };
  const preview = () => { setError(""); setDialogOpen(true); };
  const clearSelection = () => setIds([]);
  const select = (id: string, checked: boolean) => setIds((current) => checked ? [...current, id] : current.filter((candidate) => candidate !== id));
  return { receipts, error, applying, dialogOpen, setDialogOpen, selectedItems, confirm, preview, select, clearSelection };
}
