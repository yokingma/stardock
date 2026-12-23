import * as ResizablePrimitive from "react-resizable-panels";
import { cn } from "../../lib/utils.js";

function ResizablePanelGroup({ className, ...props }: ResizablePrimitive.GroupProps) {
  return <ResizablePrimitive.Group data-slot="resizable-panel-group"
    className={cn("flex h-full w-full aria-[orientation=vertical]:flex-col", className)} {...props} />;
}

function ResizablePanel(props: ResizablePrimitive.PanelProps) {
  return <ResizablePrimitive.Panel data-slot="resizable-panel" {...props} />;
}

function ResizableHandle({ className, ...props }: ResizablePrimitive.SeparatorProps) {
  return <ResizablePrimitive.Separator data-slot="resizable-handle"
    className={cn("workbench-resize-handle", className)} {...props} />;
}

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };
