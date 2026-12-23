import { Sparkles } from "lucide-react";
import { Button } from "./components/ui/button.js";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "./components/ui/Popover.js";

interface Props {
  count: number | null;
}

export function AiMaterialStatus({ count }: Props) {
  const label = count === null ? "AI 整理状态" : count > 0 ? `AI 待整理 ${count}` : "AI 整理已就绪";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="max-w-full min-w-0 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground">
          <Sparkles aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(22rem,calc(100vw-2rem))] max-w-[calc(100vw-1rem)]">
        <PopoverHeader>
          <PopoverTitle>{count === null ? "AI 整理状态" : count > 0 ? `AI 待整理 ${count} 个项目` : "AI 整理已就绪"}</PopoverTitle>
          <PopoverDescription>
            宿主 Agent 需重新读取变化资料。默认仅统计公开、可访问的收藏，不含个人备注；不影响同步和浏览。
          </PopoverDescription>
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  );
}
