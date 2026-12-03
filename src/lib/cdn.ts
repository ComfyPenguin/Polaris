import {
  ALLOWED_MIME_BY_VARIANT,
  type AllowedUploadMimeType,
  type PublicVariantKind,
  R2_PRIVATE_STAGING_PREFIX,
  R2_PUBLIC_PHOTOS_PREFIX,
  type UploadVariantKind,
  photoIdSchema,
  privateStagingKeySchema,
  publicPhotoKeySchema,
} from "./schemas/uploads";

const FULL_EXTENSION_BY_MIME: Readonly<Record<AllowedUploadMimeType, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/tiff": "tif",
};

function assertValidPhotoId(photoId: string): string {
  const parsed = photoIdSchema.safeParse(photoId);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid photo ID");
  }
  return parsed.data;
}

/**
 * Normalizes and validates a CDN base URL, enforcing HTTPS and blocking `*.r2.dev` origins.
 */
export function normalizeCdnBaseUrl(baseUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    throw new Error("CDN base URL must be a valid URL");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("CDN base URL must use https://");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "r2.dev" || hostname.endsWith(".r2.dev")) {
    throw new Error("CDN base URL must not point to a *.r2.dev domain");
  }

  if ((parsed.pathname !== "/" && parsed.pathname !== "") || parsed.search || parsed.hash) {
    throw new Error("CDN base URL must not contain a path, query string, or hash");
  }

  return new URL(parsed.origin);
}

/**
 * Returns the canonical R2 object filename for an allowed variant and MIME type pair.
 */
export function getCanonicalVariantFilename(
  variant: UploadVariantKind,
  mimeType: AllowedUploadMimeType,
): string {
  const allowedMimes = ALLOWED_MIME_BY_VARIANT[variant];
  if (!allowedMimes.includes(mimeType)) {
    throw new Error(`MIME type '${mimeType}' is not allowed for variant '${variant}'`);
  }

  if (variant === "full") {
    return `full.${FULL_EXTENSION_BY_MIME[mimeType]}`;
  }

  if (variant === "solve") {
    return "solve.jpg";
  }

  return `${variant}.webp`;
}

/**
 * Builds the scoped R2 staging prefix (`private/staging/<photoId>/`) for a photo.
 */
export function getPrivateStagingPrefix(photoId: string): string {
  const safePhotoId = assertValidPhotoId(photoId);
  return `${R2_PRIVATE_STAGING_PREFIX}/${safePhotoId}/`;
}

/**
 * Builds the scoped R2 public prefix (`public/photos/<photoId>/`) for a photo.
 */
export function getPublicPhotoPrefix(photoId: string): string {
  const safePhotoId = assertValidPhotoId(photoId);
  return `${R2_PUBLIC_PHOTOS_PREFIX}/${safePhotoId}/`;
}

/**
 * Builds a canonical private staging R2 key under `private/staging/<photoId>/`.
 */
export function buildPrivateStagingKey(
  photoId: string,
  variant: UploadVariantKind,
  mimeType: AllowedUploadMimeType,
): string {
  const prefix = getPrivateStagingPrefix(photoId);
  const filename = getCanonicalVariantFilename(variant, mimeType);
  return `${prefix}${filename}`;
}

/**
 * Builds a canonical public R2 key under `public/photos/<photoId>/` (disallowing `solve`).
 */
export function buildPublicPhotoKey(
  photoId: string,
  variant: PublicVariantKind,
  mimeType: AllowedUploadMimeType,
): string {
  if ((variant as string) === "solve") {
    throw new Error("Temporary 'solve' artifacts cannot be placed under public/photos/");
  }
  const prefix = getPublicPhotoPrefix(photoId);
  const filename = getCanonicalVariantFilename(variant, mimeType);
  return `${prefix}${filename}`;
}

/**
 * Derives the destination `public/photos/<photoId>/...` key from a promotable staging key.
 * Rejects `solve.jpg`, already-public keys, and non-canonical paths.
 */
export function derivePublicKeyFromStagingKey(stagingKey: string): string {
  const parsedStaging = privateStagingKeySchema.safeParse(stagingKey);
  if (!parsedStaging.success) {
    throw new Error(parsedStaging.error.issues[0]?.message ?? "Invalid staging R2 key");
  }

  const candidatePublicKey = parsedStaging.data.replace(
    `${R2_PRIVATE_STAGING_PREFIX}/`,
    `${R2_PUBLIC_PHOTOS_PREFIX}/`,
  );

  const parsedPublic = publicPhotoKeySchema.safeParse(candidatePublicKey);
  if (!parsedPublic.success) {
    throw new Error("Staging key cannot be promoted to public/photos/");
  }

  return parsedPublic.data;
}

/**
 * Constructs an HTTPS CDN URL for a validated `public/photos/...` object key.
 */
export function buildPublicCdnUrl(baseUrl: string, publicKey: string): string {
  const normalizedBase = normalizeCdnBaseUrl(baseUrl);
  const parsedKey = publicPhotoKeySchema.safeParse(publicKey);
  if (!parsedKey.success) {
    throw new Error(parsedKey.error.issues[0]?.message ?? "Public CDN URLs require public/photos/");
  }

  return `${normalizedBase.origin}/${parsedKey.data}`;
}

/**
 * Builds a scheme-less URL prefix (`host/public/photos/<photoId>/`) for Cloudflare Cache Purge by Prefix.
 */
export function buildCdnPurgePrefix(baseUrl: string, photoId: string): string {
  const normalizedBase = normalizeCdnBaseUrl(baseUrl);
  const safePhotoId = assertValidPhotoId(photoId);
  return `${normalizedBase.host}/${R2_PUBLIC_PHOTOS_PREFIX}/${safePhotoId}/`;
}
