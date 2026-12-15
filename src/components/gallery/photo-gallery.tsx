"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import { Loader2, Telescope } from "lucide-react";
import { useLiveAnnouncer } from "@/components/a11y/live-announcer";
import { GalleryFilters, type GalleryActiveFilters } from "@/components/gallery/gallery-filters";
import { PhotoCard } from "@/components/gallery/photo-card";
import { Button } from "@/components/ui/button";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import type { PublishedPhotoCardDto, PublishedPhotoFacetsDto } from "@/lib/schemas/photos";

export interface PhotoGalleryProps {
  readonly initialPhotos: PublishedPhotoCardDto[];
  readonly initialNextCursor: string | null;
  readonly initialFacets: PublishedPhotoFacetsDto;
  readonly initialFilters: GalleryActiveFilters;
}

function buildApiQueryString(filters: GalleryActiveFilters, cursor?: string | null): string {
  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.constellation) params.set("constellation", filters.constellation);
  if (filters.query) params.set("q", filters.query);
  if (cursor) params.set("cursor", cursor);
  return params.toString();
}

function buildBrowserUrl(filters: GalleryActiveFilters): string {
  const params = new URLSearchParams();
  if (filters.category) params.set("tipo", filters.category);
  if (filters.constellation) params.set("constellation", filters.constellation);
  if (filters.query) params.set("q", filters.query);
  const qs = params.toString();
  return qs ? `/capturas?${qs}` : "/capturas";
}

function formatResultAnnouncement(count: number): string {
  if (count === 0) return "Sin capturas encontradas";
  if (count === 1) return "1 captura encontrada";
  return `${count} capturas encontradas`;
}

/**
 * Interactive astrophotography gallery with live filtering, URL sync, cursor pagination, and Motion transitions.
 */
export function PhotoGallery({
  initialPhotos,
  initialNextCursor,
  initialFacets,
  initialFilters,
}: PhotoGalleryProps) {
  const reducedMotion = useReducedMotion();
  const { announce } = useLiveAnnouncer();

  const [photos, setPhotos] = useState<PublishedPhotoCardDto[]>(initialPhotos);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [facets, setFacets] = useState<PublishedPhotoFacetsDto>(initialFacets);
  const [filters, setFilters] = useState<GalleryActiveFilters>(initialFilters);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  async function fetchFilteredPhotos(nextFilters: GalleryActiveFilters) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setFilters(nextFilters);
    setIsLoading(true);
    setErrorMessage(null);

    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", buildBrowserUrl(nextFilters));
    }

    try {
      const qs = buildApiQueryString(nextFilters);
      const response = await fetch(qs ? `/api/photos?${qs}` : "/api/photos", {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error("No se pudieron cargar las capturas");
      }

      const data = (await response.json()) as {
        items: PublishedPhotoCardDto[];
        nextCursor: string | null;
        facets?: PublishedPhotoFacetsDto;
      };

      setPhotos(data.items);
      setNextCursor(data.nextCursor);
      if (data.facets) {
        setFacets(data.facets);
      }
      announce(formatResultAnnouncement(data.items.length));
    } catch (error) {
      if ((error as Error).name !== "AbortError") {
        setErrorMessage("No fue posible consultar el archivo de capturas.");
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }

  async function handleLoadMore() {
    if (!nextCursor || isLoadingMore) return;
    setIsLoadingMore(true);
    setErrorMessage(null);

    try {
      const qs = buildApiQueryString(filters, nextCursor);
      const response = await fetch(`/api/photos?${qs}`);
      if (!response.ok) {
        throw new Error("No se pudieron cargar más capturas");
      }

      const data = (await response.json()) as {
        items: PublishedPhotoCardDto[];
        nextCursor: string | null;
      };

      const seen = new Set(photos.map((item) => item.id));
      const appended = data.items.filter((item) => !seen.has(item.id));
      const nextTotal = photos.length + appended.length;

      setPhotos((prev) => {
        const prevSeen = new Set(prev.map((item) => item.id));
        const nextAppended = data.items.filter((item) => !prevSeen.has(item.id));
        return [...prev, ...nextAppended];
      });
      setNextCursor(data.nextCursor);
      announce(formatResultAnnouncement(nextTotal));
    } catch {
      setErrorMessage("No fue posible cargar la siguiente página de capturas.");
    } finally {
      setIsLoadingMore(false);
    }
  }

  const hasActiveFilters = Boolean(filters.category || filters.constellation || filters.query);

  return (
    <div className="space-y-8">
      <GalleryFilters
        facets={facets}
        filters={filters}
        totalVisible={photos.length}
        isLoading={isLoading}
        onFiltersChange={fetchFilteredPhotos}
      />

      {errorMessage && (
        <div
          role="alert"
          className="border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 text-sm"
        >
          <p className="text-foreground">{errorMessage}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fetchFilteredPhotos(filters)}
          >
            Reintentar
          </Button>
        </div>
      )}

      {photos.length > 0 ? (
        <ul className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {photos.map((photo, index) => (
            <motion.li
              key={photo.id}
              layout={!reducedMotion}
              initial={reducedMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={
                reducedMotion
                  ? { duration: 0 }
                  : {
                      duration: 0.32,
                      delay: Math.min(index * 0.04, 0.24),
                      ease: [0.22, 1, 0.36, 1],
                    }
              }
            >
              <PhotoCard photo={photo} />
            </motion.li>
          ))}
        </ul>
      ) : hasActiveFilters ? (
        <div className="border-border/80 bg-card/60 flex flex-col items-center justify-center gap-4 rounded-2xl border px-6 py-16 text-center">
          <Telescope className="text-primary size-8" aria-hidden="true" />
          <div className="space-y-1.5">
            <h2 className="font-display text-foreground text-xl font-medium">
              No hay capturas que coincidan con los filtros actuales
            </h2>
            <p className="text-muted-foreground max-w-md text-sm">
              Prueba otra constelación, categoría o designación de catálogo para explorar el
              archivo.
            </p>
          </div>
          <Button type="button" variant="outline" onClick={() => fetchFilteredPhotos({})}>
            Limpiar filtros
          </Button>
        </div>
      ) : (
        <div className="border-border/80 bg-card/60 flex flex-col items-center justify-center gap-4 rounded-2xl border px-6 py-16 text-center">
          <Telescope className="text-primary size-8" aria-hidden="true" />
          <div className="space-y-1.5">
            <h2 className="font-display text-foreground text-xl font-medium">
              Archivo en preparación
            </h2>
            <p className="text-muted-foreground max-w-md text-sm">
              Todavía no hay astrofotografías publicadas en el observatorio.
            </p>
          </div>
          <Button asChild variant="outline">
            <Link href="/">Volver al explorador 3D</Link>
          </Button>
        </div>
      )}

      {nextCursor && (
        <div className="flex justify-center pt-2">
          <Button
            type="button"
            variant="outline"
            disabled={isLoadingMore}
            onClick={handleLoadMore}
            className="min-w-52 rounded-full"
          >
            {isLoadingMore && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            <span>{isLoadingMore ? "Cargando capturas…" : "Cargar más capturas"}</span>
          </Button>
        </div>
      )}
    </div>
  );
}
