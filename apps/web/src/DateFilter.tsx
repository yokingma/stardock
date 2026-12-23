import { lazy, Suspense, useState } from "react";
import { format, parse } from "date-fns";
import { zhCN } from "date-fns/locale";
import { CalendarDaysIcon } from "lucide-react";
import { Button } from "./components/ui/button.js";
import { Skeleton } from "./components/ui/Skeleton.js";
import { Separator } from "./components/ui/Separator.js";
import { Label } from "./components/ui/Label.js";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/Popover.js";
import { useModalBackground } from "./use-modal-background.js";

const DATE_FORMAT = "yyyy-MM-dd";
const Calendar = lazy(() => import("./components/ui/Calendar.js").then(module => ({ default: module.Calendar })));

export function DateFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const selected = value ? parse(value, DATE_FORMAT, new Date()) : undefined;
  useModalBackground(open);
  return <div className="flex min-w-0 flex-col gap-1.5 text-xs">
    <Label htmlFor="inactiveBefore">更新早于</Label>
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button id="inactiveBefore" type="button" variant="outline" className="h-10 w-full justify-between gap-2 text-base font-normal" aria-label={`更新早于：${value || "选择日期"}`}>
        <span className={value ? "" : "text-muted-foreground"}>{value || "选择日期"}</span><CalendarDaysIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      </Button></PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} aria-label="选择更新截止日期" className="w-auto max-w-[calc(100vw-1.5rem)] p-2">
        <Suspense fallback={<Skeleton className="h-72 w-64" aria-label="正在加载日历" />}>
          <Calendar mode="single" locale={zhCN} labels={{ labelNext: () => "下个月", labelPrevious: () => "上个月", labelNav: () => "日历月份导航" }} selected={selected} defaultMonth={selected} autoFocus className="[--cell-size:2.25rem]" onSelect={date => { onChange(date ? format(date, DATE_FORMAT) : ""); setOpen(false); }} />
        </Suspense>
        <Separator />
        <div className="flex justify-between gap-2 pt-1">
          <Button type="button" variant="ghost" size="sm" onClick={() => { onChange(""); setOpen(false); }}>清除日期</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => { onChange(format(new Date(), DATE_FORMAT)); setOpen(false); }}>今天</Button>
        </div>
      </PopoverContent>
    </Popover>
  </div>;
}
