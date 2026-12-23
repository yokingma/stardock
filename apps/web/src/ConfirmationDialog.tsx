import { useRef, type ReactNode } from "react";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/Dialog.js";
import { useModalBackground } from "./use-modal-background.js";
import { LoaderCircle } from "lucide-react";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
  onConfirm: () => void;
  confirmLabel?: string;
  destructive?: boolean;
  disabled?: boolean;
  loading?: boolean;
  loadingMessage?: string;
}

export function ConfirmationDialog({ open, onOpenChange, title, description, children, onConfirm, confirmLabel = "确认应用", destructive = false, disabled = false, loading = false, loadingMessage = "正在执行…" }: Props) {
  const opener = useRef<HTMLElement | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useModalBackground(open);
  return <Dialog open={open} onOpenChange={nextOpen => { if (!loading) onOpenChange(nextOpen); }}>
    <DialogContent showCloseButton={false} className="max-h-[80dvh] overflow-auto overscroll-contain border border-border p-6 sm:max-w-[38rem]" onInteractOutside={event => event.preventDefault()} onOpenAutoFocus={event => {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      event.preventDefault();
      cancelButton.current?.focus();
    }} onCloseAutoFocus={event => {
      event.preventDefault();
      const target = opener.current?.getClientRects().length ? opener.current : [...document.querySelectorAll<HTMLElement>(".management-pane, .detail-pane, .collection-pane")].find(pane => pane.getClientRects().length);
      target?.focus();
    }}>
      <DialogHeader><DialogTitle className="text-lg font-semibold">{title}</DialogTitle><DialogDescription className="leading-relaxed">{description}</DialogDescription></DialogHeader>
      <form aria-busy={loading} onSubmit={event => { event.preventDefault(); if (!loading && !disabled) onConfirm(); }} className="grid min-w-0 gap-4">
        {children}
        {loading && <p role="status" aria-live="polite" className="m-0 flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle aria-hidden="true" className="animate-spin" />{loadingMessage}</p>}
        <DialogFooter className="m-0 flex-row flex-wrap border-0 bg-transparent p-0 pt-2">
          <Button ref={cancelButton} type="button" variant="outline" disabled={loading} onClick={() => onOpenChange(false)}>取消</Button>
          <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={disabled || loading}>{confirmLabel}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
