import { useLayoutEffect } from "react";

const backgroundOwners = new Set<symbol>();
let restoreBackground: (() => void) | undefined;

export function useModalBackground(open: boolean) {
  useLayoutEffect(() => {
    if (!open) return;
    const root = document.getElementById("root");
    if (!root) return;
    const owner = Symbol();
    if (backgroundOwners.size === 0) {
      const wasInert = root.inert;
      root.inert = true;
      restoreBackground = () => { root.inert = wasInert; };
    }
    backgroundOwners.add(owner);
    return () => {
      backgroundOwners.delete(owner);
      if (backgroundOwners.size > 0) return;
      restoreBackground?.();
      restoreBackground = undefined;
    };
  }, [open]);
}
