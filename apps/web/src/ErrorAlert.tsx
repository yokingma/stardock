import type { ReactNode } from "react";
import { CircleAlertIcon } from "lucide-react";
import { Alert, AlertDescription } from "./components/ui/Alert.js";

export function ErrorAlert({ children, className }: { children: ReactNode; className?: string }) {
  return <Alert variant="destructive" className={className}>
    <CircleAlertIcon aria-hidden="true" />
    <AlertDescription className="text-inherit [overflow-wrap:anywhere]">{children}</AlertDescription>
  </Alert>;
}
