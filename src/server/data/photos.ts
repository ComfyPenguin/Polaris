import "server-only";
import { cache } from "react";
import { getDb, type PolarisDb } from "@/db";
import {
  getPublishedPhotoBySlug,
  getPublishedPhotoFacets,
  queryPublishedPhotos,
} from "@/db/queries";
import {
  getConstellationNameEs,
  getObjectTypeLabelEs,
  mapObjectTypeToCategory,
} from "@/lib/astro/coordinates";
import { buildPublicCdnUrl } from "@/lib/cdn";
import {
  type PhotoCategory,
  type PublicPhotoDetectedObjectDto,
  type PublicPhotoEquipmentDto,
  type PublicPhotoVariantDto,
  type PublicPhotoVariantKind,
  type PublishedPhotoCardDto,
  type PublishedPhotoDetailDto,
  type PublishedPhotoFacetsDto,
  type PublishedPhotoListDto,
  type PublishedPhotosQuery,
  photoCategorySchema,
} from "@/lib/schemas/photos";
import { publicPhotoKeySchema } from "@/lib/schemas/uploads";
import { getPublicCdnBaseUrl } from "@/server/env";

interface RawPublicVariant {
  kind: string;
  r2Key: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
}

function mapPublicVariant(
  variant: RawPublicVariant,
  cdnBaseUrl: string,
): PublicPhotoVariantDto | null {
  if (variant.kind !== "thumb" && variant.kind !== "web" && variant.kind !== "full") {
    return null;
  }

  const keyCheck = publicPhotoKeySchema.safeParse(variant.r2Key);
  if (!keyCheck.success) {
    return null;
  }

  return {
    kind: variant.kind as PublicPhotoVariantKind,
    url: buildPublicCdnUrl(cdnBaseUrl, keyCheck.data),
    mimeType: variant.mimeType,
    width: variant.width,
    height: variant.height,
    sizeBytes: variant.sizeBytes,
  };
}

function mapPublicVariants(
  variants: readonly RawPublicVariant[],
  cdnBaseUrl: string,
): PublicPhotoVariantDto[] {
  const mapped: PublicPhotoVariantDto[] = [];
  for (const variant of variants) {
    const publicVariant = mapPublicVariant(variant, cdnBaseUrl);
    if (publicVariant) {
      mapped.push(publicVariant);
    }
  }
  return mapped;
}

function derivePrimaryCatalogSummary(
  detected: ReadonlyArray<{
    rawLabel: string;
    confidence: number | null;
    catalogObject: {
      designation: string;
      messier: string | null;
      objectType: string;
      constellation: string | null;
    } | null;
  }>,
): {
  primaryObjectLabel: string | null;
  primaryCategory: Exclude<PhotoCategory, "cielo-profundo"> | null;
  constellations: string[];
} {
  const sorted = [...detected].sort((a, b) => (b.confidence ?? -1) - (a.confidence ?? -1));
  const constellations = Array.from(
    new Set(
      sorted
        .map((item) => item.catalogObject?.constellation)
        .filter((code): code is string => Boolean(code)),
    ),
  );

  const primary = sorted[0];
  const primaryObjectLabel =
    primary?.catalogObject?.messier ??
    primary?.catalogObject?.designation ??
    primary?.rawLabel ??
    null;

  let primaryCategory: Exclude<PhotoCategory, "cielo-profundo"> | null = null;
  for (const item of sorted) {
    const mapped = mapObjectTypeToCategory(item.catalogObject?.objectType);
    if (mapped) {
      primaryCategory = mapped;
      break;
    }
  }

  return {
    primaryObjectLabel,
    primaryCategory,
    constellations,
  };
}

/**
 * Queries published gallery cards from D1 and resolves public R2 CDN URLs.
 */
export async function fetchPublishedPhotosPage(
  db: PolarisDb,
  cdnBaseUrl: string,
  query: Partial<PublishedPhotosQuery> = {},
): Promise<PublishedPhotoListDto> {
  const result = await queryPublishedPhotos(db, {
    category: query.category,
    constellation: query.constellation,
    query: query.query,
    cursor: query.cursor,
    limit: query.limit,
  });

  const items: PublishedPhotoCardDto[] = result.items.map((row) => {
    const variants = mapPublicVariants(row.variants, cdnBaseUrl);
    const thumbVariant = variants.find((v) => v.kind === "thumb") ?? null;
    const webVariant = variants.find((v) => v.kind === "web") ?? null;
    const summary = derivePrimaryCatalogSummary(row.detectedObjects);

    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      description: row.description,
      capturedAt: row.capturedAt,
      publishedAt: row.publishedAt,
      exposureTotalSeconds: row.exposureTotalSeconds,
      subframeCount: row.subframeCount,
      subframeSeconds: row.subframeSeconds,
      filtersSummary: row.filtersSummary,
      raDeg: row.raDeg,
      decDeg: row.decDeg,
      fovWidthDeg: row.fovWidthDeg,
      fovHeightDeg: row.fovHeightDeg,
      primaryObjectLabel: summary.primaryObjectLabel,
      primaryCategory: summary.primaryCategory,
      constellations: summary.constellations,
      thumbVariant,
      webVariant,
    };
  });

  return {
    items,
    nextCursor: result.nextCursor,
  };
}

/**
 * Loads a single strictly `published` capture with full HUD telemetry, equipment, and detected objects.
 */
export async function fetchPublishedPhotoDetail(
  db: PolarisDb,
  cdnBaseUrl: string,
  slug: string,
): Promise<PublishedPhotoDetailDto | null> {
  const row = await getPublishedPhotoBySlug(db, slug);
  if (!row) return null;

  const variants = mapPublicVariants(row.variants, cdnBaseUrl);
  const thumbVariant = variants.find((v) => v.kind === "thumb") ?? null;
  const webVariant = variants.find((v) => v.kind === "web") ?? null;
  const summary = derivePrimaryCatalogSummary(row.detectedObjects);

  const equipment: PublicPhotoEquipmentDto | null = row.equipmentProfile
    ? {
        id: row.equipmentProfile.id,
        name: row.equipmentProfile.name,
        telescope: row.equipmentProfile.telescope,
        camera: row.equipmentProfile.camera,
        mount: row.equipmentProfile.mount,
        filterWheel: row.equipmentProfile.filterWheel,
        focalLengthMm: row.equipmentProfile.focalLengthMm,
        apertureMm: row.equipmentProfile.apertureMm,
        pixelPitchUm: row.equipmentProfile.pixelPitchUm,
      }
    : null;

  const detectedObjectsDto: PublicPhotoDetectedObjectDto[] = [...row.detectedObjects]
    .sort((a, b) => (b.confidence ?? -1) - (a.confidence ?? -1))
    .map((item) => ({
      id: item.id,
      rawLabel: item.rawLabel,
      pixelX: item.pixelX,
      pixelY: item.pixelY,
      raDeg: item.raDeg,
      decDeg: item.decDeg,
      confidence: item.confidence,
      source: item.source,
      catalogObject: item.catalogObject
        ? {
            id: item.catalogObject.id,
            designation: item.catalogObject.designation,
            messier: item.catalogObject.messier,
            ngc: item.catalogObject.ngc,
            ic: item.catalogObject.ic,
            commonName: item.catalogObject.commonName,
            objectType: item.catalogObject.objectType,
            objectTypeLabel: getObjectTypeLabelEs(item.catalogObject.objectType),
            category: mapObjectTypeToCategory(item.catalogObject.objectType),
            constellation: item.catalogObject.constellation,
            constellationName: item.catalogObject.constellation
              ? getConstellationNameEs(item.catalogObject.constellation)
              : null,
            magnitude: item.catalogObject.magnitude,
          }
        : null,
    }));

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    capturedAt: row.capturedAt,
    publishedAt: row.publishedAt,
    exposureTotalSeconds: row.exposureTotalSeconds,
    subframeCount: row.subframeCount,
    subframeSeconds: row.subframeSeconds,
    isoOrGain: row.isoOrGain,
    sensorTempC: row.sensorTempC,
    filtersSummary: row.filtersSummary,
    raDeg: row.raDeg,
    decDeg: row.decDeg,
    fovWidthDeg: row.fovWidthDeg,
    fovHeightDeg: row.fovHeightDeg,
    pixelScaleArcsec: row.pixelScaleArcsec,
    orientationDeg: row.orientationDeg,
    primaryObjectLabel: summary.primaryObjectLabel,
    primaryCategory: summary.primaryCategory,
    constellations: summary.constellations,
    thumbVariant,
    webVariant,
    equipment,
    variants,
    detectedObjects: detectedObjectsDto,
  };
}

/**
 * Loads available filter facets across published captures.
 */
export async function fetchPublishedPhotoFacets(db: PolarisDb): Promise<PublishedPhotoFacetsDto> {
  return getPublishedPhotoFacets(db);
}

/**
 * Request-memoized RSC DAL helper fetching published photo cards using primitive arguments.
 */
export const getPublishedPhotosPage = cache(
  async (
    category: string,
    constellation: string,
    query: string,
    cursor: string,
    limit: number,
  ): Promise<PublishedPhotoListDto> => {
    const [db, cdnBaseUrl] = await Promise.all([getDb(), getPublicCdnBaseUrl()]);
    const parsedCategory = category ? photoCategorySchema.safeParse(category) : null;

    return fetchPublishedPhotosPage(db, cdnBaseUrl, {
      category: parsedCategory?.success ? parsedCategory.data : undefined,
      constellation: constellation || undefined,
      query: query || undefined,
      cursor: cursor || undefined,
      limit,
    });
  },
);

/**
 * Request-memoized RSC DAL helper loading a single published capture by slug.
 */
export const getPublishedPhotoDetail = cache(
  async (slug: string): Promise<PublishedPhotoDetailDto | null> => {
    const [db, cdnBaseUrl] = await Promise.all([getDb(), getPublicCdnBaseUrl()]);
    return fetchPublishedPhotoDetail(db, cdnBaseUrl, slug);
  },
);

/**
 * Request-memoized RSC DAL helper fetching filter facets for published captures.
 */
export const getPublishedPhotoFacetsCached = cache(async (): Promise<PublishedPhotoFacetsDto> => {
  const db = await getDb();
  return fetchPublishedPhotoFacets(db);
});
