import type { Metadata } from "next";
import { Suspense } from "react";
import { PhotoGallery } from "@/components/gallery/photo-gallery";
import { PublicFooter } from "@/components/layout/public-footer";
import { parsePublishedPhotosSearchParams } from "@/lib/schemas/photos";
import { getPublishedPhotoFacetsCached, getPublishedPhotosPage } from "@/server/data/photos";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Galería de capturas",
  description:
    "Explora astrofotografías de cielo profundo, galaxias, nebulosas, cúmulos y sistema solar con telemetría astrométrica y datos de exposición.",
};

interface CapturasPageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

async function GalleryArchiveContent({
  category,
  constellation,
  query,
  limit,
}: {
  readonly category?: "cielo-profundo" | "galaxias" | "nebulosas" | "cumulos" | "planetaria";
  readonly constellation?: string;
  readonly query?: string;
  readonly limit: number;
}) {
  const [pageData, facets] = await Promise.all([
    getPublishedPhotosPage(category ?? "", constellation ?? "", query ?? "", "", limit),
    getPublishedPhotoFacetsCached(),
  ]);

  return (
    <PhotoGallery
      initialPhotos={pageData.items}
      initialNextCursor={pageData.nextCursor}
      initialFacets={facets}
      initialFilters={{ category, constellation, query }}
    />
  );
}

export default async function CapturasPage({ searchParams }: CapturasPageProps) {
  const rawParams = await searchParams;
  const parsed = parsePublishedPhotosSearchParams(rawParams);
  const filters = parsed.success
    ? parsed.data
    : { category: undefined, constellation: undefined, query: undefined, limit: 24 };

  return (
    <>
      <main
        id="contenido-principal"
        tabIndex={-1}
        className="min-h-[calc(100dvh-5rem)] outline-none"
      >
        <div className="mx-auto max-w-7xl space-y-8 px-4 pt-24 pb-16 sm:px-8 sm:pt-28">
          <header className="max-w-2xl space-y-3">
            <h1 className="font-display text-foreground type-display text-3xl font-semibold sm:text-5xl">
              Archivo de capturas
            </h1>
            <p className="text-muted-foreground type-body text-sm sm:text-base">
              Fotografías astronómicas calibradas mediante plate solving y enriquecidas con el
              catálogo OpenNGC. Filtra por tipo de objeto, constelación o designación.
            </p>
          </header>

          <Suspense
            fallback={
              <div className="space-y-6" aria-busy="true" aria-label="Cargando galería de capturas">
                <div className="border-border/60 bg-card/60 h-32 animate-pulse rounded-2xl border" />
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 6 }).map((_, index) => (
                    <div
                      key={index}
                      className="border-border/60 bg-card/60 aspect-[3/3.5] animate-pulse rounded-2xl border"
                    />
                  ))}
                </div>
              </div>
            }
          >
            <GalleryArchiveContent
              category={filters.category}
              constellation={filters.constellation}
              query={filters.query}
              limit={filters.limit}
            />
          </Suspense>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
