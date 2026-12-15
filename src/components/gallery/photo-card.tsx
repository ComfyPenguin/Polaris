"use client";

import type { Route } from "next";
import Link from "next/link";
import { Aperture, Clock3, Compass } from "lucide-react";
import { SpotlightCard } from "@/components/gallery/spotlight-card";
import { Badge } from "@/components/ui/badge";
import {
  formatExposureDuration,
  getCategoryLabelEs,
  getConstellationNameEs,
} from "@/lib/astro/coordinates";
import type { PublishedPhotoCardDto } from "@/lib/schemas/photos";

export interface PhotoCardProps {
  readonly photo: PublishedPhotoCardDto;
}

function formatCaptureDate(isoString: string | null): string | null {
  if (!isoString) return null;
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

/**
 * Gallery card wrapped with `@react-bits/SpotlightCard` linking to `/capturas/[slug]`.
 */
export function PhotoCard({ photo }: PhotoCardProps) {
  const imageVariant = photo.thumbVariant ?? photo.webVariant;
  const isPlanetary = photo.primaryCategory === "planetaria";
  const spotlightColor = isPlanetary ? "#f4b860" : "#7dd3fc";
  const primaryConstellation = photo.constellations[0]
    ? getConstellationNameEs(photo.constellations[0])
    : null;
  const exposureLabel = formatExposureDuration(photo.exposureTotalSeconds);
  const captureDateLabel = formatCaptureDate(photo.capturedAt ?? photo.publishedAt);

  return (
    <SpotlightCard
      spotlightColor={spotlightColor}
      intensity={0.12}
      borderGlow={0.55}
      proximity={96}
      className="h-full"
    >
      <Link
        href={`/capturas/${photo.slug}` as Route}
        className="group focus-visible:ring-ring flex h-full flex-col rounded-2xl outline-none focus-visible:ring-2"
      >
        <div className="bg-background relative aspect-[3/2] w-full overflow-hidden">
          {imageVariant ? (
            // eslint-disable-next-line @next/next/no-img-element -- Pre-optimized R2 CDN WebP variant with explicit dimensions
            <img
              src={imageVariant.url}
              alt={photo.title}
              width={imageVariant.width ?? 800}
              height={imageVariant.height ?? 533}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
            />
          ) : (
            <div className="text-muted-foreground flex h-full w-full items-center justify-center text-xs">
              Vista previa no disponible
            </div>
          )}

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/25 to-transparent"
          />

          <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
            {photo.primaryObjectLabel && (
              <Badge className="type-telemetry bg-background/80 backdrop-blur-md">
                {photo.primaryObjectLabel}
              </Badge>
            )}
            {photo.primaryCategory && (
              <Badge
                variant="secondary"
                className="bg-background/75 text-secondary-foreground backdrop-blur-md"
              >
                {getCategoryLabelEs(photo.primaryCategory)}
              </Badge>
            )}
          </div>
        </div>

        <div className="flex flex-1 flex-col justify-between gap-4 p-4 sm:p-5">
          <div className="space-y-1.5">
            <h2 className="font-display text-foreground group-hover:text-primary text-lg font-medium tracking-wide transition-colors duration-150">
              {photo.title}
            </h2>
            {photo.description && (
              <p className="text-muted-foreground line-clamp-2 text-sm leading-relaxed">
                {photo.description}
              </p>
            )}
          </div>

          <dl className="text-muted-foreground type-telemetry border-border/60 flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3 text-xs">
            {primaryConstellation && (
              <div className="inline-flex items-center gap-1.5">
                <Compass className="text-primary/80 size-3.5" aria-hidden="true" />
                <dt className="sr-only">Constelación</dt>
                <dd>{primaryConstellation}</dd>
              </div>
            )}
            {exposureLabel && (
              <div className="inline-flex items-center gap-1.5">
                <Clock3 className="text-primary/80 size-3.5" aria-hidden="true" />
                <dt className="sr-only">Exposición</dt>
                <dd>{exposureLabel}</dd>
              </div>
            )}
            {photo.filtersSummary && (
              <div className="inline-flex items-center gap-1.5">
                <Aperture className="text-primary/80 size-3.5" aria-hidden="true" />
                <dt className="sr-only">Filtros</dt>
                <dd className="truncate">{photo.filtersSummary}</dd>
              </div>
            )}
            {captureDateLabel && (
              <div className="ml-auto">
                <dt className="sr-only">Fecha</dt>
                <dd>{captureDateLabel}</dd>
              </div>
            )}
          </dl>
        </div>
      </Link>
    </SpotlightCard>
  );
}
