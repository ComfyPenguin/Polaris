"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useLiveAnnouncer } from "@/components/a11y/live-announcer";
import { useViewportZoom } from "@/hooks/use-viewport-zoom";
import type { PublicPhotoVariantDto, PublishedPhotoDetailDto } from "@/lib/schemas/photos";

export type ViewerImageQuality = "web" | "full";

interface ViewerContextValue {
  readonly photo: PublishedPhotoDetailDto;
  readonly activeVariant: PublicPhotoVariantDto | null;
  readonly hasFullVariant: boolean;
  readonly quality: ViewerImageQuality;
  readonly setQuality: (nextQuality: ViewerImageQuality) => void;
  readonly isHudOpen: boolean;
  readonly toggleHud: () => void;
  readonly zoom: ReturnType<typeof useViewportZoom>;
  readonly handleZoomIn: () => void;
  readonly handleZoomOut: () => void;
  readonly handleResetZoom: () => void;
}

const ViewerContext = createContext<ViewerContextValue | null>(null);

export interface ViewerProviderProps {
  readonly photo: PublishedPhotoDetailDto;
  readonly children: ReactNode;
}

/**
 * Compound state provider coordinating zoom/pan, Web/Original resolution switching, and HUD panel visibility.
 */
export function ViewerProvider({ photo, children }: ViewerProviderProps) {
  const { announce } = useLiveAnnouncer();
  const zoom = useViewportZoom({
    minScale: 1,
    maxScale: 6,
    step: 0.5,
    doubleZoomScale: 2.5,
  });

  const webVariant = useMemo(
    () =>
      photo.variants.find((item) => item.kind === "web") ??
      photo.webVariant ??
      photo.variants.find((item) => item.kind === "thumb") ??
      photo.thumbVariant ??
      null,
    [photo],
  );

  const fullVariant = useMemo(
    () => photo.variants.find((item) => item.kind === "full") ?? null,
    [photo],
  );

  const hasFullVariant = Boolean(fullVariant);
  const [quality, setQualityState] = useState<ViewerImageQuality>(
    webVariant ? "web" : fullVariant ? "full" : "web",
  );
  const [isHudOpen, setIsHudOpen] = useState(true);

  const activeVariant =
    quality === "full" && fullVariant ? fullVariant : (webVariant ?? fullVariant);

  const setQuality = useCallback(
    (nextQuality: ViewerImageQuality) => {
      if (nextQuality === "full" && !fullVariant) return;
      setQualityState(nextQuality);
      announce(
        nextQuality === "full"
          ? "Resolución original activada"
          : "Resolución web optimizada activada",
      );
    },
    [announce, fullVariant],
  );

  const toggleHud = useCallback(() => {
    const next = !isHudOpen;
    setIsHudOpen(next);
    announce(next ? "Ficha técnica HUD visible" : "Ficha técnica HUD oculta");
  }, [announce, isHudOpen]);

  const handleZoomIn = useCallback(() => {
    zoom.zoomIn();
    const nextPercent = Math.round(Math.min(6, zoom.scale + 0.5) * 100);
    announce(`Zoom ${nextPercent} %`);
  }, [announce, zoom]);

  const handleZoomOut = useCallback(() => {
    zoom.zoomOut();
    const nextPercent = Math.round(Math.max(1, zoom.scale - 0.5) * 100);
    announce(`Zoom ${nextPercent} %`);
  }, [announce, zoom]);

  const handleResetZoom = useCallback(() => {
    zoom.reset();
    announce("Vista restablecida al 100 %");
  }, [announce, zoom]);

  const value = useMemo<ViewerContextValue>(
    () => ({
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
    }),
    [
      activeVariant,
      handleResetZoom,
      handleZoomIn,
      handleZoomOut,
      hasFullVariant,
      isHudOpen,
      photo,
      quality,
      setQuality,
      toggleHud,
      zoom,
    ],
  );

  return <ViewerContext.Provider value={value}>{children}</ViewerContext.Provider>;
}

/**
 * Reads the active `ViewerProvider` context, throwing clearly if mounted outside it.
 */
export function useViewer(): ViewerContextValue {
  const ctx = useContext(ViewerContext);
  if (!ctx) {
    throw new Error("useViewer must be used within a ViewerProvider");
  }
  return ctx;
}
