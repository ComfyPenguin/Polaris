import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LiveAnnouncerProvider } from "@/components/a11y/live-announcer";
import { ViewerCanvas } from "@/components/viewer/viewer-canvas";
import { ViewerHud } from "@/components/viewer/viewer-hud";
import { ViewerProvider } from "@/components/viewer/viewer-provider";
import type { PublishedPhotoDetailDto } from "@/lib/schemas/photos";

const SAMPLE_DETAIL: PublishedPhotoDetailDto = {
  id: "photo-m31",
  slug: "galaxia-andromeda-m31",
  title: "Galaxia de Andrómeda (M31)",
  description: "Captura profunda desde cielos Bortle 3.",
  capturedAt: "2026-11-18T22:15:00Z",
  publishedAt: "2026-11-20T22:00:00Z",
  exposureTotalSeconds: 14400,
  subframeCount: 48,
  subframeSeconds: 300,
  isoOrGain: "Gain 100",
  sensorTempC: -10,
  filtersSummary: "UV/IR Cut",
  raDeg: 10.68479,
  decDeg: 41.268889,
  fovWidthDeg: 3.1,
  fovHeightDeg: 2.1,
  pixelScaleArcsec: 1.94,
  orientationDeg: 35.2,
  primaryObjectLabel: "M31",
  primaryCategory: "galaxias",
  constellations: ["And"],
  thumbVariant: {
    kind: "thumb",
    url: "https://cdn-dev.polaris.andypr.dev/public/photos/photo-m31/thumb.webp",
    mimeType: "image/webp",
    width: 800,
    height: 533,
    sizeBytes: 42000,
  },
  webVariant: {
    kind: "web",
    url: "https://cdn-dev.polaris.andypr.dev/public/photos/photo-m31/web.webp",
    mimeType: "image/webp",
    width: 2400,
    height: 1600,
    sizeBytes: 340000,
  },
  variants: [
    {
      kind: "web",
      url: "https://cdn-dev.polaris.andypr.dev/public/photos/photo-m31/web.webp",
      mimeType: "image/webp",
      width: 2400,
      height: 1600,
      sizeBytes: 340000,
    },
    {
      kind: "full",
      url: "https://cdn-dev.polaris.andypr.dev/public/photos/photo-m31/full.png",
      mimeType: "image/png",
      width: 6248,
      height: 4176,
      sizeBytes: 18500000,
    },
  ],
  equipment: {
    id: "rig-1",
    name: "Askar FRA400",
    telescope: "Askar FRA400 Quintuplet",
    camera: "ZWO ASI2600MC Pro",
    mount: "ZWO AM5",
    filterWheel: "ZWO EFW 5x2",
    focalLengthMm: 400,
    apertureMm: 72,
    pixelPitchUm: 3.76,
  },
  detectedObjects: [
    {
      id: "det-1",
      rawLabel: "M31",
      pixelX: 1200,
      pixelY: 800,
      raDeg: 10.684,
      decDeg: 41.269,
      confidence: 0.99,
      source: "astrometry",
      catalogObject: {
        id: "NGC0224",
        designation: "NGC0224",
        messier: "M31",
        ngc: "NGC224",
        ic: null,
        commonName: "Andromeda Galaxy",
        objectType: "G",
        objectTypeLabel: "Galaxia",
        category: "galaxias",
        constellation: "And",
        constellationName: "Andrómeda",
        magnitude: 3.44,
      },
    },
  ],
};

function renderViewer(photo: PublishedPhotoDetailDto = SAMPLE_DETAIL) {
  return render(
    <LiveAnnouncerProvider>
      <ViewerProvider photo={photo}>
        <ViewerCanvas />
        <ViewerHud />
      </ViewerProvider>
    </LiveAnnouncerProvider>,
  );
}

describe("Detail Viewer (ViewerProvider, ViewerCanvas, ViewerHud)", () => {
  it("loads high-res web.webp by default, switches to Original, and provides WCAG zoom/pan controls", () => {
    renderViewer();

    const img = screen.getByRole("img", { name: "Galaxia de Andrómeda (M31)" });
    expect(img).toHaveAttribute(
      "src",
      "https://cdn-dev.polaris.andypr.dev/public/photos/photo-m31/web.webp",
    );
    expect(img).toHaveAttribute("fetchpriority", "high");

    expect(screen.getByText("100 %")).toBeInTheDocument();
    const zoomIn = screen.getByRole("button", { name: "Acercar" });
    const reset = screen.getByRole("button", { name: "Restablecer" });

    expect(reset).toBeDisabled();
    fireEvent.click(zoomIn);
    expect(screen.getByText("150 %")).toBeInTheDocument();
    expect(reset).toBeEnabled();

    // Directional pan buttons appear/enable when zoomed
    fireEvent.click(screen.getByRole("button", { name: "Desplazar a la derecha" }));
    fireEvent.click(reset);
    expect(screen.getByText("100 %")).toBeInTheDocument();

    // Switch quality to Original full variant
    fireEvent.click(screen.getByRole("button", { name: "Original" }));
    expect(img).toHaveAttribute(
      "src",
      "https://cdn-dev.polaris.andypr.dev/public/photos/photo-m31/full.png",
    );

    // Keyboard zoom shortcut
    const viewport = screen.getByRole("region", { name: /Visor interactivo/i });
    fireEvent.keyDown(viewport, { key: "+" });
    expect(screen.getByText("150 %")).toBeInTheDocument();
    fireEvent.keyDown(viewport, { key: "0" });
    expect(screen.getByText("100 %")).toBeInTheDocument();
  });

  it("renders astrometry, exposure, optical equipment, detected objects, and toggles HUD", () => {
    renderViewer();

    expect(screen.getByRole("heading", { name: "Galaxia de Andrómeda (M31)" })).toBeInTheDocument();
    expect(screen.getByText("00h 42m 44.35s")).toBeInTheDocument();
    expect(screen.getByText("+41° 16′ 08″")).toBeInTheDocument();
    expect(screen.getByText("3.1° × 2.1°")).toBeInTheDocument();
    expect(screen.getByText("1.94″/px")).toBeInTheDocument();
    expect(screen.getByText("35.2° E de N")).toBeInTheDocument();
    expect(screen.getByText("4h")).toBeInTheDocument();
    expect(screen.getByText("48 × 300 s")).toBeInTheDocument();
    expect(screen.getByText("Askar FRA400 Quintuplet")).toBeInTheDocument();
    expect(screen.getByText("f/5.6")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /M31/i })).toHaveAttribute("href", "/capturas?q=M31");

    const toggleHud = screen.getByRole("button", { name: "Ocultar ficha HUD" });
    fireEvent.click(toggleHud);
    expect(screen.queryByRole("complementary", { name: "Ficha técnica HUD" })).toBeNull();
    expect(screen.getByRole("button", { name: "Mostrar ficha HUD" })).toBeInTheDocument();
  });

  it("displays graceful astrometry fallback when capture has no plate solving calibration", () => {
    renderViewer({
      ...SAMPLE_DETAIL,
      raDeg: null,
      decDeg: null,
      fovWidthDeg: null,
      fovHeightDeg: null,
      pixelScaleArcsec: null,
      orientationDeg: null,
      detectedObjects: [],
    });

    expect(screen.getByText(/Sin calibración astrométrica/i)).toBeInTheDocument();
  });
});
