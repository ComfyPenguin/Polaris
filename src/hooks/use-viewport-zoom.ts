"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface UseViewportZoomOptions {
  readonly minScale?: number;
  readonly maxScale?: number;
  readonly step?: number;
  readonly doubleZoomScale?: number;
  readonly viewportSize?: ViewportSize;
}

export interface ViewportTransform {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

const DEFAULT_MIN_SCALE = 1;
const DEFAULT_MAX_SCALE = 6;
const DEFAULT_STEP = 0.5;
const DEFAULT_DOUBLE_ZOOM_SCALE = 2.5;

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function computeMaxOffsets(scale: number, size: ViewportSize): { maxX: number; maxY: number } {
  if (scale <= 1) {
    return { maxX: 0, maxY: 0 };
  }
  if (size.width > 0 && size.height > 0) {
    return {
      maxX: (size.width * (scale - 1)) / 2,
      maxY: (size.height * (scale - 1)) / 2,
    };
  }
  return {
    maxX: 400 * (scale - 1),
    maxY: 300 * (scale - 1),
  };
}

function clampPosition(
  x: number,
  y: number,
  scale: number,
  size: ViewportSize,
): { x: number; y: number } {
  if (scale <= 1) {
    return { x: 0, y: 0 };
  }
  const { maxX, maxY } = computeMaxOffsets(scale, size);
  const clampedX = clampNumber(x, -maxX, maxX);
  const clampedY = clampNumber(y, -maxY, maxY);
  return {
    x: Object.is(clampedX, -0) ? 0 : clampedX,
    y: Object.is(clampedY, -0) ? 0 : clampedY,
  };
}

/**
 * Manages zoom and pan viewport transforms with bounds clamping and pointer/keyboard support.
 */
export function useViewportZoom(options: UseViewportZoomOptions = {}) {
  const minScale = options.minScale ?? DEFAULT_MIN_SCALE;
  const maxScale = options.maxScale ?? DEFAULT_MAX_SCALE;
  const step = options.step ?? DEFAULT_STEP;
  const doubleZoomScale = clampNumber(
    options.doubleZoomScale ?? DEFAULT_DOUBLE_ZOOM_SCALE,
    minScale,
    maxScale,
  );

  const [transform, setTransform] = useState<ViewportTransform>({
    scale: minScale,
    x: 0,
    y: 0,
  });

  const viewportSizeRef = useRef<ViewportSize>(options.viewportSize ?? { width: 0, height: 0 });

  useEffect(() => {
    if (options.viewportSize) {
      viewportSizeRef.current = options.viewportSize;
    }
  }, [options.viewportSize]);

  const clampOffset = useCallback(
    (x: number, y: number, scale: number, overrideSize?: ViewportSize) => {
      return clampPosition(x, y, scale, overrideSize ?? viewportSizeRef.current);
    },
    [],
  );

  const setViewportSize = useCallback((nextSize: ViewportSize) => {
    viewportSizeRef.current = nextSize;
    setTransform((prev) => {
      const clamped = clampPosition(prev.x, prev.y, prev.scale, nextSize);
      if (clamped.x === prev.x && clamped.y === prev.y) {
        return prev;
      }
      return {
        scale: prev.scale,
        x: clamped.x,
        y: clamped.y,
      };
    });
  }, []);

  const setScale = useCallback(
    (nextScale: number) => {
      setTransform((prev) => {
        const clampedScale = clampNumber(nextScale, minScale, maxScale);
        if (clampedScale <= minScale) {
          return { scale: minScale, x: 0, y: 0 };
        }
        const ratio = clampedScale / prev.scale;
        const scaled = clampPosition(
          prev.x * ratio,
          prev.y * ratio,
          clampedScale,
          viewportSizeRef.current,
        );
        return {
          scale: clampedScale,
          x: scaled.x,
          y: scaled.y,
        };
      });
    },
    [minScale, maxScale],
  );

  const zoomAtPoint = useCallback(
    (nextScale: number, pointX: number, pointY: number, overrideSize?: ViewportSize) => {
      if (overrideSize) {
        viewportSizeRef.current = overrideSize;
      }
      setTransform((prev) => {
        const clampedScale = clampNumber(nextScale, minScale, maxScale);
        if (clampedScale <= minScale) {
          return { scale: minScale, x: 0, y: 0 };
        }
        const size = overrideSize ?? viewportSizeRef.current;
        const centerX = size.width > 0 ? size.width / 2 : pointX;
        const centerY = size.height > 0 ? size.height / 2 : pointY;
        const relX = pointX - centerX;
        const relY = pointY - centerY;
        const ratio = clampedScale / prev.scale;
        const rawX = relX - ratio * (relX - prev.x);
        const rawY = relY - ratio * (relY - prev.y);
        const clamped = clampPosition(rawX, rawY, clampedScale, size);
        return {
          scale: clampedScale,
          x: clamped.x,
          y: clamped.y,
        };
      });
    },
    [minScale, maxScale],
  );

  const zoomIn = useCallback(() => {
    setTransform((prev) => {
      const clampedScale = clampNumber(prev.scale + step, minScale, maxScale);
      const ratio = clampedScale / prev.scale;
      const clamped = clampPosition(
        prev.x * ratio,
        prev.y * ratio,
        clampedScale,
        viewportSizeRef.current,
      );
      return {
        scale: clampedScale,
        x: clamped.x,
        y: clamped.y,
      };
    });
  }, [minScale, maxScale, step]);

  const zoomOut = useCallback(() => {
    setTransform((prev) => {
      const clampedScale = clampNumber(prev.scale - step, minScale, maxScale);
      if (clampedScale <= minScale) {
        return { scale: minScale, x: 0, y: 0 };
      }
      const ratio = clampedScale / prev.scale;
      const clamped = clampPosition(
        prev.x * ratio,
        prev.y * ratio,
        clampedScale,
        viewportSizeRef.current,
      );
      return {
        scale: clampedScale,
        x: clamped.x,
        y: clamped.y,
      };
    });
  }, [minScale, maxScale, step]);

  const panBy = useCallback(
    (deltaX: number, deltaY: number) => {
      setTransform((prev) => {
        if (prev.scale <= minScale) {
          return prev;
        }
        const clamped = clampPosition(
          prev.x + deltaX,
          prev.y + deltaY,
          prev.scale,
          viewportSizeRef.current,
        );
        return {
          scale: prev.scale,
          x: clamped.x,
          y: clamped.y,
        };
      });
    },
    [minScale],
  );

  const reset = useCallback(() => {
    setTransform({ scale: minScale, x: 0, y: 0 });
  }, [minScale]);

  const toggleDoubleZoom = useCallback(
    (pointX?: number, pointY?: number, overrideSize?: ViewportSize) => {
      if (overrideSize) {
        viewportSizeRef.current = overrideSize;
      }
      setTransform((prev) => {
        if (prev.scale > minScale) {
          return { scale: minScale, x: 0, y: 0 };
        }
        const size = overrideSize ?? viewportSizeRef.current;
        if (pointX !== undefined && pointY !== undefined && size.width > 0 && size.height > 0) {
          const relX = pointX - size.width / 2;
          const relY = pointY - size.height / 2;
          const ratio = doubleZoomScale / prev.scale;
          const clamped = clampPosition(
            relX - ratio * (relX - prev.x),
            relY - ratio * (relY - prev.y),
            doubleZoomScale,
            size,
          );
          return {
            scale: doubleZoomScale,
            x: clamped.x,
            y: clamped.y,
          };
        }
        return { scale: doubleZoomScale, x: 0, y: 0 };
      });
    },
    [doubleZoomScale, minScale],
  );

  return {
    scale: transform.scale,
    x: transform.x,
    y: transform.y,
    zoomPercent: Math.round(transform.scale * 100),
    isZoomed: transform.scale > minScale,
    canZoomIn: transform.scale < maxScale,
    canZoomOut: transform.scale > minScale,
    zoomIn,
    zoomOut,
    setScale,
    zoomAtPoint,
    panBy,
    reset,
    toggleDoubleZoom,
    clampOffset,
    setViewportSize,
  };
}
