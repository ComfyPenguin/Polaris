import { and, asc, desc, eq, like, ne, or, sql, type SQL } from "drizzle-orm";
import {
  getConstellationNameEs,
  getObjectTypesForCategory,
  mapObjectTypeToCategory,
} from "@/lib/astro/coordinates";
import {
  PHOTO_CATEGORIES,
  decodePublishedPhotoCursor,
  encodePublishedPhotoCursor,
  type PhotoCategory,
  type PublishedPhotoFacetConstellationDto,
} from "@/lib/schemas/photos";
import type { PolarisDb } from "./index";
import { normalizeCatalogDesignation } from "./openngc";
import {
  catalogObjects,
  detectedObjects,
  photos,
  photoVariants,
  type CatalogObject,
} from "./schema";

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function padCatalogDesignation(normalized: string): string {
  return normalized.replace(
    /^(B|C|M|NGC|IC)(\d+)([A-Z]?)$/,
    (_, prefix: string, numDigits: string, suffix: string) => {
      const padLen = prefix === "NGC" || prefix === "IC" ? 4 : 3;
      return `${prefix}${numDigits.padStart(padLen, "0")}${suffix}`;
    },
  );
}

/**
 * Looks up a catalog entry by normalized designation (`M31`, `NGC 224`, `NGC0224`, `IC 434`, `B33`).
 */
export async function findCatalogObjectByDesignation(
  db: PolarisDb,
  rawQuery: string,
): Promise<CatalogObject | null> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  const upperRaw = trimmed.toUpperCase().replace(/\s+/g, "");
  const normalized = normalizeCatalogDesignation(trimmed);
  const paddedFromNormalized = padCatalogDesignation(normalized);

  const [match] = await db
    .select()
    .from(catalogObjects)
    .where(
      or(
        eq(catalogObjects.designation, upperRaw),
        eq(catalogObjects.designation, normalized),
        eq(catalogObjects.designation, paddedFromNormalized),
        eq(catalogObjects.messier, normalized),
        eq(catalogObjects.ngc, normalized),
        eq(catalogObjects.ic, normalized),
      ),
    )
    .orderBy(
      asc(
        sql<number>`CASE WHEN ${catalogObjects.designation} = ${upperRaw} OR ${catalogObjects.designation} = ${normalized} OR ${catalogObjects.designation} = ${paddedFromNormalized} THEN 0 ELSE 1 END`,
      ),
      asc(catalogObjects.designation),
    )
    .limit(1);

  return match ?? null;
}

export interface SearchCatalogOptions {
  query?: string;
  objectType?: string;
  constellation?: string;
  limit?: number;
}

/**
 * Searches OpenNGC catalog entries safely by designation, common name, constellation, or object type.
 */
export async function searchCatalogObjects(
  db: PolarisDb,
  options: SearchCatalogOptions = {},
): Promise<CatalogObject[]> {
  const conditions: SQL[] = [];
  const rawQuery = options.query?.trim() ?? "";
  const normalized = rawQuery ? normalizeCatalogDesignation(rawQuery) : "";
  const padded = normalized ? padCatalogDesignation(normalized) : "";

  if (rawQuery) {
    const escaped = escapeLikePattern(rawQuery.toLowerCase());
    const escapedCompact = escapeLikePattern(rawQuery.toLowerCase().replace(/\s+/g, ""));
    const likePattern = `%${escaped}%`;
    const compactPattern = `%${escapedCompact}%`;

    conditions.push(
      or(
        sql`${catalogObjects.searchText} LIKE ${likePattern} ESCAPE '\\'`,
        sql`${catalogObjects.searchText} LIKE ${compactPattern} ESCAPE '\\'`,
        sql`lower(${catalogObjects.commonName}) LIKE ${likePattern} ESCAPE '\\'`,
        eq(catalogObjects.designation, normalized),
        eq(catalogObjects.designation, padded),
        eq(catalogObjects.messier, normalized),
        eq(catalogObjects.ngc, normalized),
        eq(catalogObjects.ic, normalized),
      )!,
    );
  }

  if (options.objectType?.trim()) {
    conditions.push(eq(catalogObjects.objectType, options.objectType.trim()));
  }

  if (options.constellation?.trim()) {
    conditions.push(eq(catalogObjects.constellation, options.constellation.trim()));
  }

  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const orderByClauses: SQL[] = [];

  if (rawQuery) {
    orderByClauses.push(
      asc(
        sql<number>`CASE WHEN ${catalogObjects.designation} = ${normalized} OR ${catalogObjects.designation} = ${padded} OR ${catalogObjects.messier} = ${normalized} OR ${catalogObjects.ngc} = ${normalized} OR ${catalogObjects.ic} = ${normalized} THEN 0 ELSE 1 END`,
      ),
    );
  }

  orderByClauses.push(
    sql`CASE WHEN ${catalogObjects.magnitude} IS NULL THEN 1 ELSE 0 END`,
    asc(catalogObjects.magnitude),
    asc(catalogObjects.designation),
  );

  return db
    .select()
    .from(catalogObjects)
    .where(whereClause)
    .orderBy(...orderByClauses)
    .limit(limit);
}

export interface PublishedPhotoFilterOptions {
  category?: PhotoCategory;
  constellation?: string;
  query?: string;
  cursor?: string;
}

const publishedSortTsExpr = sql<number>`COALESCE(unixepoch(${photos.publishedAt}, 'subsec'), unixepoch(${photos.createdAt}, 'subsec'), 0)`;

/**
 * Composes Drizzle SQL filter predicates for strictly `published` captures.
 */
export function buildPublishedPhotoFilters(filters: PublishedPhotoFilterOptions = {}): SQL[] {
  const conditions: SQL[] = [eq(photos.status, "published")];

  if (filters.category) {
    const objectTypes = getObjectTypesForCategory(filters.category).map((item) =>
      item.toLowerCase(),
    );
    if (objectTypes.length > 0) {
      conditions.push(
        sql`EXISTS (
          SELECT 1
          FROM ${detectedObjects} AS d
          INNER JOIN ${catalogObjects} AS c ON c.id = d.catalog_object_id
          WHERE d.photo_id = ${photos.id}
            AND lower(c.object_type) IN (${sql.join(
              objectTypes.map((value) => sql`${value}`),
              sql`, `,
            )})
        )`,
      );
    }
  }

  const rawConstellation = filters.constellation?.trim();
  if (rawConstellation) {
    const normalizedConstellation = rawConstellation.toLowerCase();
    conditions.push(
      sql`EXISTS (
        SELECT 1
        FROM ${detectedObjects} AS d
        INNER JOIN ${catalogObjects} AS c ON c.id = d.catalog_object_id
        WHERE d.photo_id = ${photos.id}
          AND lower(c.constellation) = ${normalizedConstellation}
      )`,
    );
  }

  const rawQuery = filters.query?.trim();
  if (rawQuery) {
    const escaped = escapeLikePattern(rawQuery.toLowerCase());
    const escapedCompact = escapeLikePattern(rawQuery.toLowerCase().replace(/\s+/g, ""));
    const likePattern = `%${escaped}%`;
    const compactPattern = `%${escapedCompact}%`;
    const normalized = normalizeCatalogDesignation(rawQuery);
    const padded = padCatalogDesignation(normalized);

    conditions.push(
      sql`(
        ${photos.title} LIKE ${likePattern} ESCAPE '\\'
        OR COALESCE(${photos.description}, '') LIKE ${likePattern} ESCAPE '\\'
        OR ${photos.slug} LIKE ${likePattern} ESCAPE '\\'
        OR EXISTS (
          SELECT 1
          FROM ${detectedObjects} AS d
          LEFT JOIN ${catalogObjects} AS c ON c.id = d.catalog_object_id
          WHERE d.photo_id = ${photos.id}
            AND (
              d.raw_label LIKE ${likePattern} ESCAPE '\\'
              OR d.raw_label LIKE ${compactPattern} ESCAPE '\\'
              OR c.search_text LIKE ${likePattern} ESCAPE '\\'
              OR c.search_text LIKE ${compactPattern} ESCAPE '\\'
              OR COALESCE(c.common_name, '') LIKE ${likePattern} ESCAPE '\\'
              OR c.designation = ${normalized}
              OR c.designation = ${padded}
              OR c.messier = ${normalized}
              OR c.ngc = ${normalized}
              OR c.ic = ${normalized}
            )
        )
      )`,
    );
  }

  if (filters.cursor) {
    const decoded = decodePublishedPhotoCursor(filters.cursor);
    if (decoded) {
      conditions.push(
        sql`(${publishedSortTsExpr} < ${decoded.sortTs} OR (${publishedSortTsExpr} = ${decoded.sortTs} AND ${photos.id} < ${decoded.id}))`,
      );
    }
  }

  return conditions;
}

export interface QueryPublishedPhotosOptions extends PublishedPhotoFilterOptions {
  limit?: number;
}

/**
 * Queries strictly `published` captures with explicit public projections and cursor pagination.
 */
export async function queryPublishedPhotos(
  db: PolarisDb,
  options: QueryPublishedPhotosOptions = {},
) {
  const limit = Math.min(Math.max(options.limit ?? 24, 1), 60);
  const whereConditions = buildPublishedPhotoFilters(options);

  const rows = await db.query.photos.findMany({
    where: and(...whereConditions),
    columns: {
      exifJson: false,
      fitsHeadersJson: false,
    },
    extras: {
      sortTs: publishedSortTsExpr.as("sort_ts"),
    },
    orderBy: [desc(publishedSortTsExpr), desc(photos.id)],
    limit: limit + 1,
    with: {
      variants: {
        where: and(ne(photoVariants.kind, "solve"), like(photoVariants.r2Key, "public/photos/%")),
        columns: {
          id: true,
          kind: true,
          r2Key: true,
          mimeType: true,
          width: true,
          height: true,
          sizeBytes: true,
        },
      },
      detectedObjects: {
        columns: {
          id: true,
          rawLabel: true,
          confidence: true,
        },
        with: {
          catalogObject: {
            columns: {
              id: true,
              designation: true,
              messier: true,
              ngc: true,
              ic: true,
              commonName: true,
              objectType: true,
              constellation: true,
              magnitude: true,
            },
          },
        },
      },
    },
  });

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const lastItem = items[items.length - 1];
  const nextCursor =
    hasMore && lastItem
      ? encodePublishedPhotoCursor({
          sortTs: Number(lastItem.sortTs),
          id: lastItem.id,
        })
      : null;

  return {
    items,
    nextCursor,
  };
}

/**
 * Returns distinct constellations and categories across strictly `published` captures.
 */
export async function getPublishedPhotoFacets(db: PolarisDb): Promise<{
  categories: PhotoCategory[];
  constellations: PublishedPhotoFacetConstellationDto[];
}> {
  const rows = await db
    .selectDistinct({
      constellation: catalogObjects.constellation,
      objectType: catalogObjects.objectType,
    })
    .from(photos)
    .innerJoin(detectedObjects, eq(detectedObjects.photoId, photos.id))
    .innerJoin(catalogObjects, eq(catalogObjects.id, detectedObjects.catalogObjectId))
    .where(eq(photos.status, "published"));

  const constellationSet = new Set<string>();
  const categorySet = new Set<PhotoCategory>();

  for (const row of rows) {
    if (row.constellation) {
      constellationSet.add(row.constellation);
    }
    const mappedCategory = mapObjectTypeToCategory(row.objectType);
    if (mappedCategory) {
      categorySet.add(mappedCategory);
      if (mappedCategory !== "planetaria") {
        categorySet.add("cielo-profundo");
      }
    }
  }

  const constellations: PublishedPhotoFacetConstellationDto[] = Array.from(constellationSet)
    .sort((a, b) => a.localeCompare(b))
    .map((code) => ({
      code,
      name: getConstellationNameEs(code),
    }));

  const categories = PHOTO_CATEGORIES.filter((category) => categorySet.has(category));

  return {
    categories,
    constellations,
  };
}

export interface ListPublishedPhotosOptions {
  limit?: number;
  offset?: number;
}

/**
 * Lists strictly `published` captures ordered from newest publication date to oldest.
 */
export async function listPublishedPhotos(db: PolarisDb, options: ListPublishedPhotosOptions = {}) {
  const limit = Math.min(Math.max(options.limit ?? 24, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);

  return db.query.photos.findMany({
    where: eq(photos.status, "published"),
    orderBy: [
      desc(sql`unixepoch(${photos.publishedAt}, 'subsec')`),
      desc(photos.publishedAt),
      desc(sql`unixepoch(${photos.createdAt}, 'subsec')`),
      desc(photos.createdAt),
    ],
    limit,
    offset,
    with: {
      equipmentProfile: true,
      variants: {
        where: ne(photoVariants.kind, "solve"),
      },
    },
  });
}

/**
 * Loads a single strictly `published` capture by slug with public variants and detected objects.
 */
export async function getPublishedPhotoBySlug(db: PolarisDb, slug: string) {
  const trimmed = slug.trim();
  if (!trimmed) return null;

  const photo = await db.query.photos.findFirst({
    where: and(eq(photos.slug, trimmed), eq(photos.status, "published")),
    columns: {
      exifJson: false,
      fitsHeadersJson: false,
    },
    with: {
      equipmentProfile: true,
      variants: {
        where: ne(photoVariants.kind, "solve"),
      },
      detectedObjects: {
        with: {
          catalogObject: true,
        },
      },
    },
  });

  return photo ?? null;
}
