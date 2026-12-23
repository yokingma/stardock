import { useEffect, useState } from "react";
import { Button } from "./components/ui/button.js";

export function FullscreenButton() {
  const [active, setActive] = useState(Boolean(document.fullscreenElement));
  const [error, setError] = useState("");
  const supported = document.fullscreenEnabled;
  useEffect(() => {
    const update = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const toggle = async () => {
    setError("");
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setError("浏览器未允许全屏，请重试或使用浏览器的全屏菜单。");
    }
  };
  return (
    <div className="relative">
      <Button type="button" variant="outline" disabled={!supported} aria-pressed={active} aria-describedby={error || !supported ? "fullscreen-status" : undefined} onClick={() => void toggle()}>
        {active ? "退出全屏" : "进入全屏"}
      </Button>
      {(error || !supported) && <p id="fullscreen-status" role="status" className="fixed bottom-4 right-4 z-20 w-64 max-w-[calc(100vw-2rem)] rounded-md border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md">
        {error || "此浏览器不支持页面全屏，请使用浏览器的全屏菜单。"}
      </p>}
    </div>
  );
}
