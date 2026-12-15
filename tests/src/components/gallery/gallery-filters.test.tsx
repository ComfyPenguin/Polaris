import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GalleryFilters } from "@/components/gallery/gallery-filters";
import type { PublishedPhotoFacetsDto } from "@/lib/schemas/photos";

const FACETS: PublishedPhotoFacetsDto = {
  categories: ["cielo-profundo", "galaxias", "nebulosas", "planetaria"],
  constellations: [
    { code: "And", name: "Andrómeda" },
    { code: "Ori", name: "Orión" },
  ],
};

describe("GalleryFilters", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("renders category chips, constellation select, and triggers filter updates", () => {
    const onFiltersChange = vi.fn();

    render(
      <GalleryFilters
        facets={FACETS}
        filters={{}}
        onFiltersChange={onFiltersChange}
        totalVisible={4}
      />,
    );

    const allButton = screen.getByRole("button", { name: "Todas" });
    const galaxiesButton = screen.getByRole("button", { name: "Galaxias" });
    expect(allButton).toHaveAttribute("aria-pressed", "true");
    expect(galaxiesButton).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(galaxiesButton);
    expect(onFiltersChange).toHaveBeenCalledWith({ category: "galaxias" });

    const constellationSelect = screen.getByLabelText("Constelación");
    fireEvent.change(constellationSelect, { target: { value: "Ori" } });
    expect(onFiltersChange).toHaveBeenCalledWith({ constellation: "Ori" });
  });

  it("fetches catalog suggestions with debounce and allows selecting or clearing filters", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () =>
      Response.json({
        items: [
          {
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
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const onFiltersChange = vi.fn();
    render(
      <GalleryFilters
        facets={FACETS}
        filters={{ category: "galaxias" }}
        onFiltersChange={onFiltersChange}
        totalVisible={1}
      />,
    );

    const input = screen.getByLabelText("Buscar por objeto, catálogo o título");
    fireEvent.change(input, { target: { value: "M31" } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const suggestion = screen.getByRole("option", { name: /M31/i });
    fireEvent.click(suggestion);
    expect(onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ query: "M31" }));

    fireEvent.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    expect(onFiltersChange).toHaveBeenCalledWith({});
  });
});
