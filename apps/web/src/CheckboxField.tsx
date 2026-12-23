import { useId, type ReactNode } from "react";
import { Checkbox } from "./components/ui/Checkbox.js";
import { Label } from "./components/ui/Label.js";
import { cn } from "./lib/utils.js";

export function CheckboxField({ checked, onCheckedChange, disabled, ariaLabel, className, children }: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return <div className={cn("flex min-h-11 min-w-0 items-center gap-3 text-sm", className)}>
    <Checkbox id={id} className="after:pointer-events-none" checked={checked} disabled={disabled} aria-label={ariaLabel} onCheckedChange={next => onCheckedChange(next === true)} />
    <Label htmlFor={id} className="min-w-0 flex-1 cursor-pointer py-2 text-inherit leading-relaxed font-normal [overflow-wrap:anywhere]">{children}</Label>
  </div>;
}
