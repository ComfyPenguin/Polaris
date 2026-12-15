import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useViewportZoom } from "@/hooks/use-viewport-zoom";

describe("useViewportZoom", () => {
  it("starts at 1x centered and exposes initial flags", () => {
    const { result } = renderHook(() => useViewportZoom());

    expect(result.current.scale).toBe(1);
    expect(result.current.x).toBe(0);
    expect(result.current.y).toBe(0);
    expect(result.current.zoomPercent).toBe(100);
    expect(result.current.isZoomed).toBe(false);
    expect(result.current.canZoomIn).toBe(true);
    expect(result.current.canZoomOut).toBe(false);
  });

  it("clamps zoomIn and zoomOut strictly within [minScale, maxScale] and recenters at 1x", () => {
    const { result } = renderHook(() =>
      useViewportZoom({
        minScale: 1,
        maxScale: 6,
        step: 1,
        viewportSize: { width: 1000, height: 600 },
      }),
    );

    act(() => {
      result.current.zoomIn();
      result.current.zoomIn();
    });
    expect(result.current.scale).toBe(3);
    expect(result.current.zoomPercent).toBe(300);
    expect(result.current.isZoomed).toBe(true);
    expect(result.current.canZoomOut).toBe(true);

    act(() => {
      result.current.panBy(200, -100);
    });
    expect(result.current.x).toBe(200);
    expect(result.current.y).toBe(-100);

    // Zooming past maxScale clamps at 6x
    act(() => {
      result.current.setScale(10);
    });
    expect(result.current.scale).toBe(6);
    expect(result.current.canZoomIn).toBe(false);

    // Zooming below minScale clamps at 1x and resets pan to (0, 0)
    act(() => {
      result.current.setScale(0.2);
    });
    expect(result.current.scale).toBe(1);
    expect(result.current.x).toBe(0);
    expect(result.current.y).toBe(0);
    expect(result.current.canZoomOut).toBe(false);
  });

  it("anchors zoomAtPoint around the pointer coordinate and clamps pan offsets within bounds", () => {
    const { result } = renderHook(() =>
      useViewportZoom({
        minScale: 1,
        maxScale: 6,
        viewportSize: { width: 1000, height: 600 },
      }),
    );

    act(() => {
      // Point at (700, 300) -> +200px right of center, 0px vertically
      result.current.zoomAtPoint(2, 700, 300);
    });

    expect(result.current.scale).toBe(2);
    expect(result.current.x).toBe(-200);
    expect(result.current.y).toBe(0);

    // Panning beyond half-overflow ((1000 * (2 - 1)) / 2 = 500) clamps to +-500, +-300
    act(() => {
      result.current.panBy(-2000, 2000);
    });
    expect(result.current.x).toBe(-500);
    expect(result.current.y).toBe(300);

    act(() => {
      result.current.reset();
    });
    expect(result.current.scale).toBe(1);
    expect(result.current.x).toBe(0);
    expect(result.current.y).toBe(0);
  });

  it("toggles double-zoom between 1x and doubleZoomScale", () => {
    const { result } = renderHook(() =>
      useViewportZoom({
        doubleZoomScale: 2.5,
        viewportSize: { width: 800, height: 600 },
      }),
    );

    act(() => {
      result.current.toggleDoubleZoom(400, 300);
    });
    expect(result.current.scale).toBe(2.5);
    expect(result.current.zoomPercent).toBe(250);

    act(() => {
      result.current.toggleDoubleZoom();
    });
    expect(result.current.scale).toBe(1);
    expect(result.current.x).toBe(0);
    expect(result.current.y).toBe(0);
  });
});
