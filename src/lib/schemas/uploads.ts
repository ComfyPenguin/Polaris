import { z } from "zod";

const MIB = 1024 * 1024;

export const R2_PRIVATE_STAGING_PREFIX = "private/staging" as const;
export const R2_PUBLIC_PHOTOS_PREFIX = "public/photos" as const;

export const UPLOAD_VARIANT_KINDS = ["thumb", "web", "full", "solve"] as const;
export type UploadVariantKind = (typeof UPLOAD_VARIANT_KINDS)[number];

export const PUBLIC_VARIANT_KINDS = ["thumb", "web", "full"] as const;
export type PublicVariantKind = (typeof PUBLIC_VARIANT_KINDS)[number];

export const FULL_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/tiff",
] as const;
export type AllowedUploadMimeType = (typeof FULL_IMAGE_MIME_TYPES)[number];

export const ALLOWED_MIME_BY_VARIANT: Readonly<
  Record<UploadVariantKind, readonly AllowedUploadMimeType[]>
> = {
  thumb: ["image/webp"],
  web: ["image/webp"],
  solve: ["image/jpeg"],
  full: FULL_IMAGE_MIME_TYPES,
};

export const MAX_SIZE_BYTES_BY_VARIANT: Readonly<Record<UploadVariantKind, number>> = {
  thumb: 2 * MIB,
  solve: 5 * MIB,
  web: 15 * MIB,
  full: 50 * MIB,
};

export const PRESIGN_MIN_TTL_SECONDS = 30;
export const PRESIGN_DEFAULT_TTL_SECONDS = 300;
export const PRESIGN_MAX_TTL_SECONDS = 900;

const PHOTO_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const STAGING_FILENAME_PATTERN =
  /^(?:thumb\.webp|web\.webp|solve\.jpg|full\.(?:jpg|png|webp|tif))$/;
const PUBLIC_FILENAME_PATTERN = /^(?:thumb\.webp|web\.webp|full\.(?:jpg|png|webp|tif))$/;

export const photoIdSchema = z
  .string()
  .trim()
  .min(1, "Photo ID is required")
  .max(64, "Photo ID must be at most 64 characters")
  .regex(
    PHOTO_ID_PATTERN,
    "Photo ID must start with an alphanumeric character and contain only letters, digits, hyphens, or underscores",
  );
export type PhotoId = z.infer<typeof photoIdSchema>;

export const uploadVariantKindSchema = z.enum(UPLOAD_VARIANT_KINDS);
export const allowedUploadMimeTypeSchema = z.enum(FULL_IMAGE_MIME_TYPES);

export const presignTtlSecondsSchema = z
  .number()
  .int("Expiration TTL must be an integer number of seconds")
  .min(PRESIGN_MIN_TTL_SECONDS, `Expiration TTL must be at least ${PRESIGN_MIN_TTL_SECONDS}s`)
  .max(PRESIGN_MAX_TTL_SECONDS, `Expiration TTL must be at most ${PRESIGN_MAX_TTL_SECONDS}s`);

function validateVariantFileConstraints(
  value: {
    variant: UploadVariantKind;
    mimeType: AllowedUploadMimeType;
    sizeBytes: number;
  },
  ctx: z.RefinementCtx,
): void {
  const allowedMimes = ALLOWED_MIME_BY_VARIANT[value.variant];
  if (!allowedMimes.includes(value.mimeType)) {
    ctx.addIssue({
      code: "custom",
      path: ["mimeType"],
      message: `MIME type '${value.mimeType}' is not allowed for variant '${value.variant}'`,
    });
  }

  const maxSize = MAX_SIZE_BYTES_BY_VARIANT[value.variant];
  if (value.sizeBytes > maxSize) {
    ctx.addIssue({
      code: "custom",
      path: ["sizeBytes"],
      message: `File size ${value.sizeBytes} exceeds maximum ${maxSize} bytes for variant '${value.variant}'`,
    });
  }
}

export const presignUploadFileSchema = z
  .object({
    variant: uploadVariantKindSchema,
    mimeType: allowedUploadMimeTypeSchema,
    sizeBytes: z.number().int("File size must be an integer").positive("File size must be > 0"),
  })
  .superRefine(validateVariantFileConstraints);

export type PresignUploadFileInput = z.input<typeof presignUploadFileSchema>;
export type PresignUploadFile = z.infer<typeof presignUploadFileSchema>;

export const presignUploadRequestSchema = z
  .object({
    photoId: photoIdSchema,
    variant: uploadVariantKindSchema,
    mimeType: allowedUploadMimeTypeSchema,
    sizeBytes: z.number().int("File size must be an integer").positive("File size must be > 0"),
    expiresInSeconds: presignTtlSecondsSchema.default(PRESIGN_DEFAULT_TTL_SECONDS),
  })
  .superRefine(validateVariantFileConstraints);

export type PresignUploadRequestInput = z.input<typeof presignUploadRequestSchema>;
export type PresignUploadRequest = z.infer<typeof presignUploadRequestSchema>;

export const presignBatchUploadRequestSchema = z
  .object({
    photoId: photoIdSchema,
    files: z
      .array(presignUploadFileSchema)
      .min(1, "At least one file is required")
      .max(UPLOAD_VARIANT_KINDS.length, "At most 4 variants may be presigned per batch"),
    expiresInSeconds: presignTtlSecondsSchema.default(PRESIGN_DEFAULT_TTL_SECONDS),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<UploadVariantKind>();
    for (let index = 0; index < value.files.length; index += 1) {
      const file = value.files[index];
      if (!file) continue;
      if (seen.has(file.variant)) {
        ctx.addIssue({
          code: "custom",
          path: ["files", index, "variant"],
          message: `Duplicate variant '${file.variant}' in upload batch`,
        });
      }
      seen.add(file.variant);
    }
  });

export type PresignBatchUploadRequestInput = z.input<typeof presignBatchUploadRequestSchema>;
export type PresignBatchUploadRequest = z.infer<typeof presignBatchUploadRequestSchema>;

function hasCanonicalKeyStructure(
  key: string,
  expectedPrefix: string,
  filenamePattern: RegExp,
): boolean {
  if (key.startsWith("/")) return false;
  const segments = key.split("/");
  if (segments.length !== 4 || segments.includes("..")) return false;
  const [root, scope, photoId, filename] = segments;
  if (`${root}/${scope}` !== expectedPrefix) return false;
  if (!photoId || !PHOTO_ID_PATTERN.test(photoId)) return false;
  if (!filename || !filenamePattern.test(filename)) return false;
  return true;
}

export const privateStagingKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine(
    (value) => hasCanonicalKeyStructure(value, R2_PRIVATE_STAGING_PREFIX, STAGING_FILENAME_PATTERN),
    "R2 staging key must match private/staging/<photoId>/<canonical-variant>",
  );
export type PrivateStagingKey = z.infer<typeof privateStagingKeySchema>;

export const publicPhotoKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine(
    (value) => hasCanonicalKeyStructure(value, R2_PUBLIC_PHOTOS_PREFIX, PUBLIC_FILENAME_PATTERN),
    "R2 public key must match public/photos/<photoId>/<thumb.webp|web.webp|full.<ext>>",
  );
export type PublicPhotoKey = z.infer<typeof publicPhotoKeySchema>;
