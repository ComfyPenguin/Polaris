import { z } from "zod";
import { DETECTED_OBJECT_SOURCES, PHOTO_STATUSES, PHOTO_VARIANT_KINDS } from "./schema";

export const slugSchema = z
  .string()
  .trim()
  .min(1, "Slug is required")
  .max(120, "Slug must be at most 120 characters")
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "Slug must contain lowercase alphanumeric words and hyphens",
  );

export const r2KeySchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine((value) => !value.startsWith("/"), "R2 key must not start with '/'")
  .refine((value) => !value.split("/").includes(".."), "R2 key must not contain path traversal")
  .refine(
    (value) => value.startsWith("private/staging/") || value.startsWith("public/photos/"),
    "R2 key must live under private/staging/ or public/photos/",
  );

export const raDegSchema = z.number().finite().min(0).lt(360);
export const decDegSchema = z.number().finite().min(-90).max(90);

export const isoUtcTimestampSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

export const equipmentProfileInputSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(160),
  telescope: z.string().trim().max(160).nullable().optional(),
  camera: z.string().trim().max(160).nullable().optional(),
  mount: z.string().trim().max(160).nullable().optional(),
  filterWheel: z.string().trim().max(160).nullable().optional(),
  focalLengthMm: z.number().finite().positive().max(20000).nullable().optional(),
  apertureMm: z.number().finite().positive().max(10000).nullable().optional(),
  pixelPitchUm: z.number().finite().positive().max(100).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

export const createPhotoInputSchema = z.object({
  id: z.string().trim().min(1).max(64),
  slug: slugSchema,
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).nullable().optional(),
  status: z.enum(PHOTO_STATUSES).default("processing"),
  capturedAt: isoUtcTimestampSchema.nullable().optional(),
  publishedAt: isoUtcTimestampSchema.nullable().optional(),
  exposureTotalSeconds: z.number().finite().nonnegative().nullable().optional(),
  subframeCount: z.number().int().nonnegative().nullable().optional(),
  subframeSeconds: z.number().finite().nonnegative().nullable().optional(),
  isoOrGain: z.string().trim().max(64).nullable().optional(),
  sensorTempC: z.number().finite().min(-273.15).max(150).nullable().optional(),
  filtersSummary: z.string().trim().max(240).nullable().optional(),
  exifJson: z.string().nullable().optional(),
  fitsHeadersJson: z.string().nullable().optional(),
  equipmentProfileId: z.string().trim().min(1).max(64).nullable().optional(),
  raDeg: raDegSchema.nullable().optional(),
  decDeg: decDegSchema.nullable().optional(),
  fovWidthDeg: z.number().finite().positive().max(180).nullable().optional(),
  fovHeightDeg: z.number().finite().positive().max(180).nullable().optional(),
  pixelScaleArcsec: z.number().finite().positive().max(1000).nullable().optional(),
  orientationDeg: z.number().finite().min(-360).max(360).nullable().optional(),
});

export const photoVariantInputSchema = z.object({
  id: z.string().trim().min(1).max(64),
  photoId: z.string().trim().min(1).max(64),
  kind: z.enum(PHOTO_VARIANT_KINDS),
  r2Key: r2KeySchema,
  mimeType: z.enum(["image/webp", "image/jpeg", "image/png", "image/tiff"]),
  width: z.number().int().positive().max(100000).nullable().optional(),
  height: z.number().int().positive().max(100000).nullable().optional(),
  sizeBytes: z.number().int().positive(),
});

export const detectedObjectInputSchema = z.object({
  id: z.string().trim().min(1).max(64),
  photoId: z.string().trim().min(1).max(64),
  catalogObjectId: z.string().trim().min(1).max(64).nullable().optional(),
  rawLabel: z.string().trim().min(1).max(160),
  pixelX: z.number().finite().nonnegative().nullable().optional(),
  pixelY: z.number().finite().nonnegative().nullable().optional(),
  raDeg: raDegSchema.nullable().optional(),
  decDeg: decDegSchema.nullable().optional(),
  confidence: z.number().finite().min(0).max(1).nullable().optional(),
  source: z.enum(DETECTED_OBJECT_SOURCES).default("astrometry"),
});

export const catalogSearchParamsSchema = z.object({
  query: z.string().trim().max(120).optional(),
  objectType: z.string().trim().max(32).optional(),
  constellation: z.string().trim().max(16).optional(),
  limit: z.number().int().min(1).max(100).default(25),
});
