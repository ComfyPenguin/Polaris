import "server-only";
import { cache } from "react";
import { getDb, type PolarisDb } from "@/db";
import { searchCatalogObjects } from "@/db/queries";
import {
  getConstellationNameEs,
  getObjectTypeLabelEs,
  mapObjectTypeToCategory,
} from "@/lib/astro/coordinates";
import type { CatalogSearchItemDto, CatalogSearchQuery } from "@/lib/schemas/catalog";

/**
 * Searches OpenNGC catalog entries and maps rows to minimal public Spanish DTOs.
 */
export async function fetchCatalogSearch(
  db: PolarisDb,
  params: Partial<CatalogSearchQuery> = {},
): Promise<CatalogSearchItemDto[]> {
  const rows = await searchCatalogObjects(db, {
    query: params.query,
    objectType: params.objectType,
    constellation: params.constellation,
    limit: params.limit ?? 15,
  });

  return rows.map((row) => ({
    id: row.id,
    designation: row.designation,
    messier: row.messier,
    ngc: row.ngc,
    ic: row.ic,
    commonName: row.commonName,
    objectType: row.objectType,
    objectTypeLabel: getObjectTypeLabelEs(row.objectType),
    category: mapObjectTypeToCategory(row.objectType),
    constellation: row.constellation,
    constellationName: row.constellation ? getConstellationNameEs(row.constellation) : null,
    magnitude: row.magnitude,
  }));
}

/**
 * Request-memoized RSC DAL helper searching catalog entries using primitive arguments.
 */
export const searchCatalogCached = cache(
  async (
    query: string,
    objectType: string,
    constellation: string,
    limit: number,
  ): Promise<CatalogSearchItemDto[]> => {
    const db = await getDb();
    return fetchCatalogSearch(db, {
      query: query || undefined,
      objectType: objectType || undefined,
      constellation: constellation || undefined,
      limit,
    });
  },
);
