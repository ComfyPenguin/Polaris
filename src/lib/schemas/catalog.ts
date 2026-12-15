import { z } from "zod";
import type { PhotoCategory } from "./photos";

function emptyStringToUndefined(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

export const catalogSearchQuerySchema = z.object({
  query: z.preprocess(emptyStringToUndefined, z.string().trim().max(120).optional()),
  objectType: z.preprocess(emptyStringToUndefined, z.string().trim().max(32).optional()),
  constellation: z.preprocess(emptyStringToUndefined, z.string().trim().max(16).optional()),
  limit: z.preprocess(emptyStringToUndefined, z.coerce.number().int().min(1).max(50).default(15)),
});

export type CatalogSearchQueryInput = z.input<typeof catalogSearchQuerySchema>;
export type CatalogSearchQuery = z.infer<typeof catalogSearchQuerySchema>;

export interface CatalogSearchItemDto {
  id: string;
  designation: string;
  messier: string | null;
  ngc: string | null;
  ic: string | null;
  commonName: string | null;
  objectType: string;
  objectTypeLabel: string;
  category: Exclude<PhotoCategory, "cielo-profundo"> | null;
  constellation: string | null;
  constellationName: string | null;
  magnitude: number | null;
}

/**
 * Parses OpenNGC catalog search query parameters from `URLSearchParams`.
 */
export function parseCatalogSearchParams(searchParams: URLSearchParams) {
  return catalogSearchQuerySchema.safeParse({
    query: searchParams.get("query") ?? searchParams.get("q") ?? undefined,
    objectType: searchParams.get("objectType") ?? undefined,
    constellation: searchParams.get("constellation") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
  });
}
