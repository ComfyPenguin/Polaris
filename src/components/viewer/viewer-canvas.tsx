"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useViewer } from "@/components/viewer/viewer-provider";
import { Button } from "@/components/ui/button";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { cn } from "@/lib/utils";

const PAN_STEP_PX = 96;

/**
 * Interactive high-resolution capture viewport with pointer/wheel zoom and WCAG 2.2 single-pointer/keyboard controls.
 */
export function ViewerCanvas({ className }: { readonly className?: string }) {
  const reducedMotion = useReducedMotion();
  const {
    photo,
    activeVariant,
    hasFullVariant,
    quality,
    setQuality,
    isHudOpen,
    toggleHud,
    zoom,
    handleZoomIn,
    handleZoomOut,
    handleResetZoom,
  } = useViewer();

  const viewportRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const {
    scale,
    x,
    y,
    zoomPercent,
    isZoomed,
    canZoomIn,
    canZoomOut,
    setViewportSize,
    zoomAtPoint,
    panBy,
    toggleDoubleZoom,
  } = zoom;

  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return undefined;

    const measure = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [setViewportSize]);

  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return undefined;

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !isZoomed && event.deltaY > 0) {
        return;
      }
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      const pointX = event.clientX - rect.left;
      const pointY = event.clientY - rect.top;
      const stepDelta = event.deltaY < 0 ? 0.35 : -0.35;
      zoomAtPoint(scale + stepDelta, pointX, pointY, {
        width: rect.width,
        height: rect.height,
      });
    };

    node.addEventListener("wheel", handleWheel, { passive: false });
    return () => node.removeEventListener("wheel", handleWheel);
  }, [isZoomed, scale, zoomAtPoint]);

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!isZoomed || event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragStateRef.current = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
    };
    setIsDragging(true);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.lastX;
    const dy = event.clientY - drag.lastY;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    panBy(dx, dy);
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    dragStateRef.current = null;
    setIsDragging(false);
  }

  function handleDoubleClick(event: React.MouseEvent<HTMLDivElement>) {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) {
      toggleDoubleZoom();
      return;
    }
    toggleDoubleZoom(event.clientX - rect.left, event.clientY - rect.top, {
      width: rect.width,
      height: rect.height,
    });
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      handleZoomIn();
      return;
    }
    if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      handleZoomOut();
      return;
    }
    if (event.key === "0") {
      event.preventDefault();
      handleResetZoom();
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      panBy(0, PAN_STEP_PX);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      panBy(0, -PAN_STEP_PX);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      panBy(PAN_STEP_PX, 0);
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      panBy(-PAN_STEP_PX, 0);
    }
  }

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div
        ref={viewportRef}
        role="region"
        aria-label={`Visor interactivo de ${photo.title}`}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onDoubleClick={handleDoubleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{ touchAction: isZoomed ? "none" : "pan-y" }}
        className={cn(
          "border-border/80 focus-visible:ring-ring relative flex h-[56dvh] min-h-[380px] w-full items-center justify-center overflow-hidden rounded-2xl border bg-[#02040a] select-none focus-visible:ring-2 focus-visible:outline-none lg:h-[74dvh]",
          isZoomed ? (isDragging ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in",
        )}
      >
        {activeVariant ? (
          // eslint-disable-next-line @next/next/no-img-element -- Interactive high-res R2 CDN viewport using direct CSS transform
          <img
            src={activeVariant.url}
            alt={photo.title}
            width={activeVariant.width ?? 2400}
            height={activeVariant.height ?? 1600}
            fetchPriority="high"
            draggable={false}
            style={{
              transform: `translate3d(${x}px, ${y}px, 0) scale(${scale})`,
              transition:
                isDragging || reducedMotion
                  ? "none"
                  : "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
            className="max-h-full max-w-full object-contain will-change-transform"
          />
        ) : (
          <p className="text-muted-foreground text-sm">Imagen de alta resolución no disponible.</p>
        )}

        <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2">
          <span className="border-border/70 bg-background/80 text-muted-foreground type-telemetry rounded-full border px-3 py-1 text-xs backdrop-blur-md">
            {quality === "full" && hasFullVariant ? "Original" : "Web optimizada"}
            {activeVariant?.width && activeVariant?.height
              ? ` · ${activeVariant.width} × ${activeVariant.height}`
              : ""}
          </span>
        </div>
      </div>

      <div
        role="toolbar"
        aria-label="Controles del visor de astrofotografía"
        className="border-border/80 bg-card/85 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-2.5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Alejar"
            disabled={!canZoomOut}
            onClick={handleZoomOut}
          >
            <ZoomOut className="size-4" aria-hidden="true" />
          </Button>
          <span
            aria-live="off"
            className="text-foreground type-telemetry min-w-14 text-center text-xs font-medium"
          >
            {zoomPercent} %
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Acercar"
            disabled={!canZoomIn}
            onClick={handleZoomIn}
          >
            <ZoomIn className="size-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Restablecer"
            disabled={!isZoomed}
            onClick={handleResetZoom}
            className="ml-1"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Restablecer</span>
          </Button>
        </div>

        <div
          className="flex items-center gap-1"
          role="group"
          aria-label="Desplazamiento de encuadre"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Desplazar a la izquierda"
            disabled={!isZoomed}
            onClick={() => panBy(PAN_STEP_PX, 0)}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Desplazar arriba"
            disabled={!isZoomed}
            onClick={() => panBy(0, PAN_STEP_PX)}
          >
            <ArrowUp className="size-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Desplazar abajo"
            disabled={!isZoomed}
            onClick={() => panBy(0, -PAN_STEP_PX)}
          >
            <ArrowDown className="size-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Desplazar a la derecha"
            disabled={!isZoomed}
            onClick={() => panBy(-PAN_STEP_PX, 0)}
          >
            <ArrowRight className="size-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasFullVariant && (
            <div
              role="group"
              aria-label="Calidad de imagen"
              className="border-border/70 bg-background/70 inline-flex rounded-lg border p-0.5"
            >
              <button
                type="button"
                aria-pressed={quality === "web"}
                onClick={() => setQuality("web")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  quality === "web"
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Web
              </button>
              <button
                type="button"
                aria-pressed={quality === "full"}
                onClick={() => setQuality("full")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  quality === "full"
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Original
              </button>
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={isHudOpen}
            onClick={toggleHud}
          >
            {isHudOpen ? (
              <>
                <PanelRightClose className="size-4" aria-hidden="true" />
                <span>Ocultar ficha HUD</span>
              </>
            ) : (
              <>
                <PanelRightOpen className="size-4" aria-hidden="true" />
                <span>Mostrar ficha HUD</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
