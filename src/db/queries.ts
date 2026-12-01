import { and, asc, desc, eq, ne, or, sql, type SQL } from "drizzle-orm";
import type { PolarisDb } from "./index";
import { normalizeCatalogDesignation } from "./openngc";
import { catalogObjects, photos, photoVariants, type CatalogObject } from "./schema";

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
