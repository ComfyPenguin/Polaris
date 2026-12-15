"use client";

import { ViewerCanvas } from "@/components/viewer/viewer-canvas";
import { ViewerHud } from "@/components/viewer/viewer-hud";
import { useViewer } from "@/components/viewer/viewer-provider";

/**
 * Responsive split layout for the detail viewer (~70% canvas / ~30% collapsible HUD on desktop).
 */
export function ViewerWorkspace() {
  const { isHudOpen } = useViewer();

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
      <ViewerCanvas className={isHudOpen ? "lg:col-span-8" : "lg:col-span-12"} />
      <ViewerHud className="lg:col-span-4" />
    </div>
  );
}
