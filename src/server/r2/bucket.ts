import "server-only";
import {
  derivePublicKeyFromStagingKey,
  getPrivateStagingPrefix,
  getPublicPhotoPrefix,
} from "@/lib/cdn";
import {
  R2_PRIVATE_STAGING_PREFIX,
  R2_PUBLIC_PHOTOS_PREFIX,
  photoIdSchema,
  privateStagingKeySchema,
} from "@/lib/schemas/uploads";
import type { CdnPurgeConfig } from "@/server/env";
import {
  conflictError,
  fromZodError,
  isAppError,
  notFoundError,
  storageError,
  validationError,
} from "@/server/errors";
import { purgePhotoCdnCache } from "./cdn-purge";

const DEFAULT_LIST_PAGE_LIMIT = 1000;
const DEFAULT_DELETE_BATCH_SIZE = 1000;

export const PUBLIC_CACHE_CONTROL = "public, max-age=31536000, immutable" as const;

export type PhotoCdnPurgeHandler =
  ((photoId: string) => Promise<unknown>) | { config: CdnPurgeConfig; fetchImpl?: typeof fetch };

export interface R2ListDeleteOptions {
  pageLimit?: number;
  deleteBatchSize?: number;
}

export interface PromotePhotoVariantsOptions {
  stagingKeys?: readonly string[];
  pageLimit?: number;
}

export interface PromotedVariantInfo {
  sourceKey: string;
  destinationKey: string;
  sizeBytes: number;
  contentType?: string;
}

export interface PromotePhotoVariantsResult {
  photoId: string;
  promotedKeys: PromotedVariantInfo[];
}

export interface UnpublishPhotoOptions extends R2ListDeleteOptions {
  cdnPurge: PhotoCdnPurgeHandler;
}

export interface UnpublishPhotoResult {
  photoId: string;
  deletedPublicCount: number;
  deletedPublicKeys: string[];
  cdnPurged: true;
}

export interface DeletePhotoAssetsResult {
  photoId: string;
  deletedPublicCount: number;
  deletedStagingCount: number;
  cdnPurged: true;
}

function assertValidPhotoId(photoId: string): string {
  const parsed = photoIdSchema.safeParse(photoId);
  if (!parsed.success) {
    throw fromZodError(parsed.error, "Invalid photo ID for R2 operation");
  }
  return parsed.data;
}

function assertScopedPhotoPrefix(prefix: string): string {
  if (!prefix || prefix.startsWith("/")) {
    throw validationError("R2 prefix must be relative and non-empty");
  }

  const segments = prefix.split("/");
  // Expected shape: `<root>/<scope>/<photoId>/` -> 4 segments ending with empty string
  if (segments.length !== 4 || segments[3] !== "" || segments.includes("..")) {
    throw validationError("R2 prefix must be scoped to a single photo directory");
  }

  const [root, scope, photoId] = segments;
  const baseScope = `${root}/${scope}`;
  if (baseScope !== R2_PRIVATE_STAGING_PREFIX && baseScope !== R2_PUBLIC_PHOTOS_PREFIX) {
    throw validationError("R2 prefix must reside under private/staging/ or public/photos/");
  }

  const parsedId = photoIdSchema.safeParse(photoId);
  if (!parsedId.success) {
    throw validationError("R2 prefix contains an invalid photo ID");
  }

  return `${baseScope}/${parsedId.data}/`;
}

async function runCdnPurge(photoId: string, cdnPurge: PhotoCdnPurgeHandler): Promise<void> {
  if (typeof cdnPurge === "function") {
    await cdnPurge(photoId);
    return;
  }

  await purgePhotoCdnCache(photoId, cdnPurge.config, {
    fetchImpl: cdnPurge.fetchImpl,
  });
}

/**
 * Lists all R2 object keys under a validated photo-scoped prefix across paginated results.
 */
export async function listKeysByPrefix(
  bucket: R2Bucket,
  prefix: string,
  options?: Pick<R2ListDeleteOptions, "pageLimit">,
): Promise<string[]> {
  const safePrefix = assertScopedPhotoPrefix(prefix);
  const limit = Math.max(1, options?.pageLimit ?? DEFAULT_LIST_PAGE_LIMIT);

  const keys: string[] = [];
  let cursor: string | undefined;

  while (true) {
    const listed = await bucket.list({
      prefix: safePrefix,
      limit,
      ...(cursor ? { cursor } : {}),
    });

    for (const object of listed.objects) {
      keys.push(object.key);
    }

    if (!listed.truncated) {
      break;
    }
    cursor = listed.cursor;
  }

  return keys;
}

/**
 * Deletes all R2 objects under a validated photo-scoped prefix in bounded batches.
 */
export async function deleteKeysByPrefix(
  bucket: R2Bucket,
  prefix: string,
  options?: R2ListDeleteOptions,
): Promise<{ deletedKeys: string[]; deletedCount: number }> {
  const keys = await listKeysByPrefix(bucket, prefix, options);
  if (keys.length === 0) {
    return { deletedKeys: [], deletedCount: 0 };
  }

  const batchSize = Math.max(
    1,
    Math.min(1000, options?.deleteBatchSize ?? DEFAULT_DELETE_BATCH_SIZE),
  );
  for (let offset = 0; offset < keys.length; offset += batchSize) {
    const chunk = keys.slice(offset, offset + batchSize);
    await bucket.delete(chunk);
  }

  return {
    deletedKeys: keys,
    deletedCount: keys.length,
  };
}

interface CreatedPublicObject {
  key: string;
  etag: string;
  version: string;
}

async function rollbackCreatedPublicObjects(
  bucket: R2Bucket,
  createdObjects: readonly CreatedPublicObject[],
): Promise<{ rollbackFailed: boolean; orphanedPublicKeys?: string[] }> {
  if (createdObjects.length === 0) {
    return { rollbackFailed: false };
  }

  let keysPendingCleanup = createdObjects.map((entry) => entry.key);

  try {
    const heads = await Promise.all(
      createdObjects.map(async (entry) => ({
        entry,
        current: await bucket.head(entry.key),
      })),
    );

    const ownedKeysToDelete = heads
      .filter(
        ({ entry, current }) =>
          current !== null && current.etag === entry.etag && current.version === entry.version,
      )
      .map(({ entry }) => entry.key);

    keysPendingCleanup = ownedKeysToDelete;

    if (ownedKeysToDelete.length > 0) {
      await bucket.delete(ownedKeysToDelete);
    }
    return { rollbackFailed: false };
  } catch {
    return {
      rollbackFailed: true,
      orphanedPublicKeys: keysPendingCleanup,
    };
  }
}

/**
 * Streams promotable variants (`thumb.webp`, `web.webp`, `full.<ext>`) from `private/staging/<photoId>/`
 * to `public/photos/<photoId>/` without overwriting existing public objects.
 *
 * Concurrency policy: strict per-`photoId` serialization across publish/withdraw/republish belongs in
 * the D1 service layer (`COM-15`). Because R2 `delete()` does not accept `onlyIf`, rollback verifies
 * each object's `etag` and `version` before deleting so a failed attempt cannot remove variants
 * republished later by another operation.
 */
export async function promotePhotoVariantsToPublic(
  bucket: R2Bucket,
  photoId: string,
  options?: PromotePhotoVariantsOptions,
): Promise<PromotePhotoVariantsResult> {
  const safePhotoId = assertValidPhotoId(photoId);
  const stagingPrefix = getPrivateStagingPrefix(safePhotoId);

  let mappings: Array<{ sourceKey: string; destinationKey: string }>;

  if (options?.stagingKeys) {
    if (options.stagingKeys.length === 0) {
      throw validationError("At least one staging key must be provided for promotion");
    }

    mappings = options.stagingKeys.map((rawKey) => {
      const parsedStaging = privateStagingKeySchema.safeParse(rawKey);
      if (!parsedStaging.success || !parsedStaging.data.startsWith(stagingPrefix)) {
        throw validationError(`Staging key '${rawKey}' does not belong to '${stagingPrefix}'`);
      }

      try {
        const destinationKey = derivePublicKeyFromStagingKey(parsedStaging.data);
        return { sourceKey: parsedStaging.data, destinationKey };
      } catch (error) {
        throw validationError(
          error instanceof Error ? error.message : "Staging key cannot be promoted",
        );
      }
    });
  } else {
    const discoveredKeys = await listKeysByPrefix(bucket, stagingPrefix, options);
    const promotableKeys = discoveredKeys.filter((key) => !key.endsWith("/solve.jpg"));

    if (promotableKeys.length === 0) {
      throw notFoundError(`No promotable staging objects found for photo '${safePhotoId}'`, {
        photoId: safePhotoId,
      });
    }

    mappings = promotableKeys.map((sourceKey) => ({
      sourceKey,
      destinationKey: derivePublicKeyFromStagingKey(sourceKey),
    }));
  }

  const existingHeads = await Promise.all(
    mappings.map(async ({ destinationKey }) => ({
      destinationKey,
      exists: (await bucket.head(destinationKey)) !== null,
    })),
  );
  const existingKeys = existingHeads
    .filter((entry) => entry.exists)
    .map((entry) => entry.destinationKey);

  if (existingKeys.length > 0) {
    throw conflictError("Public destination objects already exist; unpublish before re-promoting", {
      photoId: safePhotoId,
      existingKeys,
    });
  }

  const createdPublicObjects: CreatedPublicObject[] = [];
  const promotedKeys: PromotedVariantInfo[] = [];

  for (const { sourceKey, destinationKey } of mappings) {
    try {
      const sourceObject = await bucket.get(sourceKey);
      if (!sourceObject) {
        const rollback = await rollbackCreatedPublicObjects(bucket, createdPublicObjects);
        throw notFoundError(`Staging object '${sourceKey}' was not found`, {
          photoId: safePhotoId,
          sourceKey,
          ...(rollback.rollbackFailed ? rollback : {}),
        });
      }

      const contentType = sourceObject.httpMetadata?.contentType;
      const putResult = await bucket.put(destinationKey, sourceObject.body, {
        onlyIf: { etagDoesNotMatch: "*" },
        httpMetadata: {
          ...(contentType ? { contentType } : {}),
          cacheControl: PUBLIC_CACHE_CONTROL,
        },
        customMetadata: sourceObject.customMetadata,
      });

      if (putResult === null) {
        const rollback = await rollbackCreatedPublicObjects(bucket, createdPublicObjects);
        throw conflictError(`Public destination object '${destinationKey}' already exists`, {
          photoId: safePhotoId,
          destinationKey,
          ...(rollback.rollbackFailed ? rollback : {}),
        });
      }

      createdPublicObjects.push({
        key: destinationKey,
        etag: putResult.etag,
        version: putResult.version,
      });
      promotedKeys.push({
        sourceKey,
        destinationKey,
        sizeBytes: sourceObject.size,
        ...(contentType ? { contentType } : {}),
      });
    } catch (error) {
      if (isAppError(error)) {
        throw error;
      }

      const rollback = await rollbackCreatedPublicObjects(bucket, createdPublicObjects);
      throw storageError(`Failed promoting '${sourceKey}' to '${destinationKey}'`, {
        details: {
          photoId: safePhotoId,
          sourceKey,
          destinationKey,
          ...(rollback.rollbackFailed ? rollback : {}),
        },
        cause: error,
      });
    }
  }

  return {
    photoId: safePhotoId,
    promotedKeys,
  };
}

/**
 * Deletes all objects under `public/photos/<photoId>/` while keeping staging intact, then purges CDN cache.
 */
export async function unpublishPhotoFromPublic(
  bucket: R2Bucket,
  photoId: string,
  options: UnpublishPhotoOptions,
): Promise<UnpublishPhotoResult> {
  const safePhotoId = assertValidPhotoId(photoId);
  const publicPrefix = getPublicPhotoPrefix(safePhotoId);

  const { deletedKeys, deletedCount } = await deleteKeysByPrefix(bucket, publicPrefix, options);
  await runCdnPurge(safePhotoId, options.cdnPurge);

  return {
    photoId: safePhotoId,
    deletedPublicCount: deletedCount,
    deletedPublicKeys: deletedKeys,
    cdnPurged: true,
  };
}

/**
 * Idempotently deletes both public and staging R2 objects for a photo, then purges CDN cache.
 */
export async function deletePhotoAssets(
  bucket: R2Bucket,
  photoId: string,
  options: UnpublishPhotoOptions,
): Promise<DeletePhotoAssetsResult> {
  const safePhotoId = assertValidPhotoId(photoId);
  const publicPrefix = getPublicPhotoPrefix(safePhotoId);
  const stagingPrefix = getPrivateStagingPrefix(safePhotoId);

  const publicDeletion = await deleteKeysByPrefix(bucket, publicPrefix, options);
  const stagingDeletion = await deleteKeysByPrefix(bucket, stagingPrefix, options);
  await runCdnPurge(safePhotoId, options.cdnPurge);

  return {
    photoId: safePhotoId,
    deletedPublicCount: publicDeletion.deletedCount,
    deletedStagingCount: stagingDeletion.deletedCount,
    cdnPurged: true,
  };
}

/**
 * Removes the temporary `private/staging/<photoId>/solve.jpg` file after Plate Solving completes.
 */
export async function deleteStagingSolveArtifact(bucket: R2Bucket, photoId: string): Promise<void> {
  const safePhotoId = assertValidPhotoId(photoId);
  const solveKey = `${getPrivateStagingPrefix(safePhotoId)}solve.jpg`;
  await bucket.delete(solveKey);
}
