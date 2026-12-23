import { Label } from "./components/ui/Label.js";
import { useModalBackground } from "./use-modal-background.js";
import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/Select.js";

const ALL_OPTIONS_VALUE = "all";
const OPTION_VALUE_PREFIX = "value:";
interface FilterOption { value: string; label: string }
interface Props {
  name: string;
  label: string;
  allLabel: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly FilterOption[];
}

export function FilterSelect({ name, label, allLabel, value, onChange, options }: Props) {
  const [open, setOpen] = useState(false);
  useModalBackground(open);
  const labelId = `filter-${name}-label`;
  return <div className="flex min-w-0 flex-col gap-1.5 text-xs">
    <Label id={labelId} htmlFor={name}>{label}</Label>
    <Select open={open} onOpenChange={setOpen} value={value ? `${OPTION_VALUE_PREFIX}${value}` : ALL_OPTIONS_VALUE} onValueChange={next => onChange(next === ALL_OPTIONS_VALUE ? "" : next.slice(OPTION_VALUE_PREFIX.length))}>
      <SelectTrigger id={name} aria-labelledby={labelId}><SelectValue /></SelectTrigger>
      <SelectContent aria-labelledby={labelId} position="popper" align="start" sideOffset={6} collisionPadding={12}>
        <SelectItem value={ALL_OPTIONS_VALUE}>{allLabel}</SelectItem>
        {options.map(option => <SelectItem key={option.value} value={`${OPTION_VALUE_PREFIX}${option.value}`}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  </div>;
}
