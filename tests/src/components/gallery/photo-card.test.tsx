import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PhotoCard } from "@/components/gallery/photo-card";
import type { PublishedPhotoCardDto } from "@/lib/schemas/photos";

const SAMPLE_PHOTO: PublishedPhotoCardDto = {
  id: "photo-1",
  slug: "galaxia-andromeda-m31",
  title: "Galaxia de Andrómeda",
  description: "Núcleo y polvo interestelar",
  capturedAt: "2026-11-18T22:15:00Z",
  publishedAt: "2026-11-20T22:00:00Z",
  exposureTotalSeconds: 14400,
  subframeCount: 48,
  subframeSeconds: 300,
  filtersSummary: "UV/IR Cut",
  raDeg: 10.6847,
  decDeg: 41.2689,
  fovWidthDeg: 3.1,
  fovHeightDeg: 2.1,
  primaryObjectLabel: "M31",
  primaryCategory: "galaxias",
  constellations: ["And"],
  thumbVariant: {
    kind: "thumb",
    url: "https://cdn-dev.polaris.andypr.dev/public/photos/photo-1/thumb.webp",
    mimeType: "image/webp",
    width: 800,
    height: 533,
    sizeBytes: 42000,
  },
  webVariant: {
    kind: "web",
    url: "https://cdn-dev.polaris.andypr.dev/public/photos/photo-1/web.webp",
    mimeType: "image/webp",
    width: 2400,
    height: 1600,
    sizeBytes: 340000,
  },
};

describe("PhotoCard", () => {
  it("renders CDN thumbnail image, semantic link to detail page, and capture telemetry", () => {
    render(<PhotoCard photo={SAMPLE_PHOTO} />);

    const link = screen.getByRole("link", { name: /Galaxia de Andrómeda/i });
    expect(link).toHaveAttribute("href", "/capturas/galaxia-andromeda-m31");

    const img = screen.getByRole("img", { name: "Galaxia de Andrómeda" });
    expect(img).toHaveAttribute(
      "src",
      "https://cdn-dev.polaris.andypr.dev/public/photos/photo-1/thumb.webp",
    );
    expect(img).toHaveAttribute("width", "800");
    expect(img).toHaveAttribute("height", "533");
    expect(img).toHaveAttribute("loading", "lazy");

    expect(screen.getByText("M31")).toBeInTheDocument();
    expect(screen.getByText("Andrómeda")).toBeInTheDocument();
    expect(screen.getByText("4h")).toBeInTheDocument();
  });
});
