import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveAnnouncerProvider } from "@/components/a11y/live-announcer";
import { PhotoGallery } from "@/components/gallery/photo-gallery";
import type { PublishedPhotoCardDto, PublishedPhotoFacetsDto } from "@/lib/schemas/photos";

const mockReplaceState = vi.fn();

const PHOTO_1: PublishedPhotoCardDto = {
  id: "photo-1",
  slug: "andromeda-m31",
  title: "Galaxia de Andrómeda",
  description: null,
  capturedAt: "2026-11-18T22:00:00Z",
  publishedAt: "2026-11-20T22:00:00Z",
  exposureTotalSeconds: 14400,
  subframeCount: 48,
  subframeSeconds: 300,
  filtersSummary: null,
  raDeg: 10.68,
  decDeg: 41.27,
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
    sizeBytes: 40000,
  },
  webVariant: null,
};

const PHOTO_2: PublishedPhotoCardDto = {
  ...PHOTO_1,
  id: "photo-2",
  slug: "nebulosa-orion-m42",
  title: "Gran Nebulosa de Orión",
  primaryObjectLabel: "M42",
  primaryCategory: "nebulosas",
  constellations: ["Ori"],
};

const FACETS: PublishedPhotoFacetsDto = {
  categories: ["cielo-profundo", "galaxias", "nebulosas"],
  constellations: [
    { code: "And", name: "Andrómeda" },
    { code: "Ori", name: "Orión" },
  ],
};

describe("PhotoGallery", () => {
  beforeEach(() => {
    vi.spyOn(window.history, "replaceState").mockImplementation(mockReplaceState);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders initial cards, filters via /api/photos, paginates, and announces updates", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          items: [PHOTO_2],
          nextCursor: null,
          facets: FACETS,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          items: [PHOTO_1],
          nextCursor: null,
          facets: FACETS,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveAnnouncerProvider>
        <PhotoGallery
          initialPhotos={[PHOTO_1]}
          initialNextCursor="cursor-next"
          initialFacets={FACETS}
          initialFilters={{}}
        />
      </LiveAnnouncerProvider>,
    );

    expect(screen.getByRole("link", { name: /Galaxia de Andrómeda/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Nebulosas" }));

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Gran Nebulosa de Orión/i })).toBeInTheDocument();
    });
    expect(screen.getByRole("status")).toHaveTextContent(/1 captura/i);

    fireEvent.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Galaxia de Andrómeda/i })).toBeInTheDocument();
    });
  });

  it("loads additional pages when clicking Cargar más capturas and handles empty filter results", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          items: [PHOTO_2],
          nextCursor: null,
          facets: FACETS,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          items: [],
          nextCursor: null,
          facets: FACETS,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <LiveAnnouncerProvider>
        <PhotoGallery
          initialPhotos={[PHOTO_1]}
          initialNextCursor="cursor-2"
          initialFacets={FACETS}
          initialFilters={{}}
        />
      </LiveAnnouncerProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Cargar más capturas/i }));

    await waitFor(() => {
      expect(screen.getByRole("link", { name: /Gran Nebulosa de Orión/i })).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: /Galaxia de Andrómeda/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Constelación"), { target: { value: "Ori" } });
    await waitFor(() => {
      expect(
        screen.getByText(/No hay capturas que coincidan con los filtros/i),
      ).toBeInTheDocument();
    });
  });
});
