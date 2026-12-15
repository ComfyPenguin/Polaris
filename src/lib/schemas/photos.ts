import { z } from "zod";
import type { PhotoVariantKind } from "@/db/schema";

export const PHOTO_CATEGORIES = [
  "cielo-profundo",
  "galaxias",
  "nebulosas",
  "cumulos",
  "planetaria",
] as const;

export type PhotoCategory = (typeof PHOTO_CATEGORIES)[number];
export const photoCategorySchema = z.enum(PHOTO_CATEGORIES);

export const slugSchema = z
  .string()
  .trim()
  .min(1, "Slug is required")
  .max(120, "Slug must be at most 120 characters")
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Slug must contain lowercase alphanumeric words and hyphens",
  );

export const publishedPhotoCursorSchema = z.object({
  sortTs: z.number().finite(),
  id: z.string().trim().min(1).max(64),
});

export type PublishedPhotoCursor = z.infer<typeof publishedPhotoCursorSchema>;

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) {
    return null;
  }
  const padded = encoded
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(encoded.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Encodes a deterministic pagination cursor for published photo queries.
 */
export function encodePublishedPhotoCursor(cursor: PublishedPhotoCursor): string {
  const validated = publishedPhotoCursorSchema.parse(cursor);
  return toBase64Url(JSON.stringify(validated));
}

/**
 * Decodes and validates an opaque pagination cursor, returning `null` if malformed.
 */
export function decodePublishedPhotoCursor(raw: string): PublishedPhotoCursor | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const decoded = fromBase64Url(trimmed);
  if (!decoded) return null;
  try {
    const parsedJson: unknown = JSON.parse(decoded);
    const validated = publishedPhotoCursorSchema.safeParse(parsedJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

function emptyStringToUndefined(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

export const publishedPhotosQuerySchema = z.object({
  category: z.preprocess(emptyStringToUndefined, photoCategorySchema.optional()),
  constellation: z.preprocess(emptyStringToUndefined, z.string().trim().min(2).max(16).optional()),
  query: z.preprocess(emptyStringToUndefined, z.string().trim().max(120).optional()),
  cursor: z.preprocess(
    emptyStringToUndefined,
    z
      .string()
      .trim()
      .min(1)
      .max(256)
      .refine((value) => decodePublishedPhotoCursor(value) !== null, "Invalid pagination cursor")
      .optional(),
  ),
  limit: z.preprocess(emptyStringToUndefined, z.coerce.number().int().min(1).max(60).default(24)),
});

export type PublishedPhotosQueryInput = z.input<typeof publishedPhotosQuerySchema>;
export type PublishedPhotosQuery = z.infer<typeof publishedPhotosQuerySchema>;

type SearchParamsInput = URLSearchParams | Record<string, string | string[] | undefined>;

function readParam(input: SearchParamsInput, key: string): string | undefined {
  if (input instanceof URLSearchParams) {
    return input.get(key) ?? undefined;
  }
  const value = input[key];
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

/**
 * Parses gallery search parameters from `URLSearchParams` or Next.js `searchParams` objects,
 * normalizing `tipo` -> `category` and `q` -> `query`.
 */
export function parsePublishedPhotosSearchParams(input: SearchParamsInput) {
  return publishedPhotosQuerySchema.safeParse({
    category: readParam(input, "category") ?? readParam(input, "tipo"),
    constellation: readParam(input, "constellation") ?? readParam(input, "constelacion"),
    query: readParam(input, "query") ?? readParam(input, "q"),
    cursor: readParam(input, "cursor"),
    limit: readParam(input, "limit"),
  });
}

export type PublicPhotoVariantKind = Exclude<PhotoVariantKind, "solve">;

export interface PublicPhotoVariantDto {
  kind: PublicPhotoVariantKind;
  url: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
}

export interface PublicPhotoEquipmentDto {
  id: string;
  name: string;
  telescope: string | null;
  camera: string | null;
  mount: string | null;
  filterWheel: string | null;
  focalLengthMm: number | null;
  apertureMm: number | null;
  pixelPitchUm: number | null;
}

export interface PublicPhotoDetectedObjectDto {
  id: string;
  rawLabel: string;
  pixelX: number | null;
  pixelY: number | null;
  raDeg: number | null;
  decDeg: number | null;
  confidence: number | null;
  source: "astrometry" | "simbad" | "manual";
  catalogObject: {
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
  } | null;
}

export interface PublishedPhotoCardDto {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  capturedAt: string | null;
  publishedAt: string | null;
  exposureTotalSeconds: number | null;
  subframeCount: number | null;
  subframeSeconds: number | null;
  filtersSummary: string | null;
  raDeg: number | null;
  decDeg: number | null;
  fovWidthDeg: number | null;
  fovHeightDeg: number | null;
  primaryObjectLabel: string | null;
  primaryCategory: Exclude<PhotoCategory, "cielo-profundo"> | null;
  constellations: string[];
  thumbVariant: PublicPhotoVariantDto | null;
  webVariant: PublicPhotoVariantDto | null;
}

export interface PublishedPhotoDetailDto extends PublishedPhotoCardDto {
  isoOrGain: string | null;
  sensorTempC: number | null;
  pixelScaleArcsec: number | null;
  orientationDeg: number | null;
  equipment: PublicPhotoEquipmentDto | null;
  variants: PublicPhotoVariantDto[];
  detectedObjects: PublicPhotoDetectedObjectDto[];
}

export interface PublishedPhotoFacetConstellationDto {
  code: string;
  name: string;
}

export interface PublishedPhotoFacetsDto {
  categories: PhotoCategory[];
  constellations: PublishedPhotoFacetConstellationDto[];
}

export interface PublishedPhotoListDto {
  items: PublishedPhotoCardDto[];
  nextCursor: string | null;
}
