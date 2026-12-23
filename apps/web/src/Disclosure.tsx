import { useState, type ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./components/ui/Collapsible.js";

export function Disclosure({ title, children, className }: { title: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return <Collapsible open={open} onOpenChange={setOpen} className={className}>
    <CollapsibleTrigger asChild><Button type="button" variant="ghost" className="h-auto min-h-10 w-full justify-between gap-3 whitespace-normal px-0 py-2 text-left text-sm font-semibold hover:bg-transparent hover:text-primary">
      <span>{title}</span><ChevronDownIcon aria-hidden="true" className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
    </Button></CollapsibleTrigger>
    <CollapsibleContent forceMount hidden={!open}>{children}</CollapsibleContent>
  </Collapsible>;
}
