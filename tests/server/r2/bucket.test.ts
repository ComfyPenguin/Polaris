import { describe, expect, it, vi } from "vitest";
import { InMemoryR2Bucket } from "@tests/mocks/r2-bucket";
import { AppError } from "@/server/errors";
import {
  PUBLIC_CACHE_CONTROL,
  deleteKeysByPrefix,
  deletePhotoAssets,
  deleteStagingSolveArtifact,
  listKeysByPrefix,
  promotePhotoVariantsToPublic,
  unpublishPhotoFromPublic,
} from "@/server/r2/bucket";

describe("R2Bucket staging, promotion, and deletion operations", () => {
  describe("listKeysByPrefix and deleteKeysByPrefix", () => {
    it("paginates across truncated list responses and deletes in configurable chunks", async () => {
      const bucket = new InMemoryR2Bucket();
      const keys = [
        "private/staging/photo-1/full.jpg",
        "private/staging/photo-1/solve.jpg",
        "private/staging/photo-1/thumb.webp",
        "private/staging/photo-1/web.webp",
        "private/staging/photo-2/web.webp",
      ];

      for (const key of keys) {
        await bucket.put(key, `payload:${key}`, {
          httpMetadata: { contentType: "image/webp" },
        });
      }

      const listed = await listKeysByPrefix(bucket, "private/staging/photo-1/", {
        pageLimit: 2,
      });
      expect(listed).toEqual([
        "private/staging/photo-1/full.jpg",
        "private/staging/photo-1/solve.jpg",
        "private/staging/photo-1/thumb.webp",
        "private/staging/photo-1/web.webp",
      ]);

      const deleted = await deleteKeysByPrefix(bucket, "private/staging/photo-1/", {
        pageLimit: 2,
        deleteBatchSize: 2,
      });
      expect(deleted.deletedCount).toBe(4);
      expect(deleted.deletedKeys).toEqual(listed);
      expect(bucket.keys()).toEqual(["private/staging/photo-2/web.webp"]);

      // Idempotent when prefix has no objects
      const secondDelete = await deleteKeysByPrefix(bucket, "private/staging/photo-1/");
      expect(secondDelete).toEqual({ deletedKeys: [], deletedCount: 0 });
    });

    it("rejects arbitrary prefixes, leading slashes, and traversal with VALIDATION_ERROR", async () => {
      const bucket = new InMemoryR2Bucket();

      for (const badPrefix of [
        "",
        "/private/staging/photo-1/",
        "private/staging/../secret/",
        "arbitrary/prefix/",
        "private/staging/",
      ]) {
        await expect(listKeysByPrefix(bucket, badPrefix)).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          status: 400,
        });
        await expect(deleteKeysByPrefix(bucket, badPrefix)).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          status: 400,
        });
      }
    });
  });

  describe("promotePhotoVariantsToPublic", () => {
    it("promotes thumb, web, and full from private/staging to public/photos and ignores solve.jpg", async () => {
      const bucket = new InMemoryR2Bucket();
      await bucket.put("private/staging/photo-1/thumb.webp", "thumb-bytes", {
        httpMetadata: { contentType: "image/webp" },
      });
      await bucket.put("private/staging/photo-1/web.webp", "web-bytes", {
        httpMetadata: { contentType: "image/webp" },
      });
      await bucket.put("private/staging/photo-1/full.jpg", "full-bytes", {
        httpMetadata: { contentType: "image/jpeg" },
      });
      await bucket.put("private/staging/photo-1/solve.jpg", "solve-bytes", {
        httpMetadata: { contentType: "image/jpeg" },
      });

      const promoted = await promotePhotoVariantsToPublic(bucket, "photo-1");

      expect(promoted.photoId).toBe("photo-1");
      expect(promoted.promotedKeys).toEqual([
        {
          sourceKey: "private/staging/photo-1/full.jpg",
          destinationKey: "public/photos/photo-1/full.jpg",
          sizeBytes: "full-bytes".length,
          contentType: "image/jpeg",
        },
        {
          sourceKey: "private/staging/photo-1/thumb.webp",
          destinationKey: "public/photos/photo-1/thumb.webp",
          sizeBytes: "thumb-bytes".length,
          contentType: "image/webp",
        },
        {
          sourceKey: "private/staging/photo-1/web.webp",
          destinationKey: "public/photos/photo-1/web.webp",
          sizeBytes: "web-bytes".length,
          contentType: "image/webp",
        },
      ]);

      expect(await bucket.head("public/photos/photo-1/solve.jpg")).toBeNull();

      const publicWeb = await bucket.get("public/photos/photo-1/web.webp");
      expect(publicWeb).not.toBeNull();
      expect(await publicWeb!.text()).toBe("web-bytes");
      expect(publicWeb!.httpMetadata?.contentType).toBe("image/webp");
      expect(publicWeb!.httpMetadata?.cacheControl).toBe(PUBLIC_CACHE_CONTROL);

      const publicFull = await bucket.get("public/photos/photo-1/full.jpg");
      expect(publicFull!.httpMetadata?.contentType).toBe("image/jpeg");
    });

    it("rejects explicit stagingKeys containing solve.jpg or another photo's keys", async () => {
      const bucket = new InMemoryR2Bucket();
      await bucket.put("private/staging/photo-1/solve.jpg", "solve", {
        httpMetadata: { contentType: "image/jpeg" },
      });
      await bucket.put("private/staging/photo-2/web.webp", "other", {
        httpMetadata: { contentType: "image/webp" },
      });

      await expect(
        promotePhotoVariantsToPublic(bucket, "photo-1", {
          stagingKeys: ["private/staging/photo-1/solve.jpg"],
        }),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        status: 400,
      });

      await expect(
        promotePhotoVariantsToPublic(bucket, "photo-1", {
          stagingKeys: ["private/staging/photo-2/web.webp"],
        }),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        status: 400,
      });
    });

    it("throws NOT_FOUND when no promotable staging objects exist", async () => {
      const bucket = new InMemoryR2Bucket();
      await bucket.put("private/staging/photo-1/solve.jpg", "only-solve");

      await expect(promotePhotoVariantsToPublic(bucket, "photo-1")).rejects.toMatchObject({
        code: "NOT_FOUND",
        status: 404,
      });

      await expect(
        promotePhotoVariantsToPublic(bucket, "photo-1", {
          stagingKeys: ["private/staging/photo-1/web.webp"],
        }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND",
        status: 404,
      });
    });

    it("rolls back newly created public keys and throws STORAGE_ERROR if a copy fails mid-promotion", async () => {
      const bucket = new InMemoryR2Bucket({
        shouldFailPut: (key) => key === "public/photos/photo-1/web.webp",
      });

      await bucket.put("private/staging/photo-1/thumb.webp", "thumb-bytes", {
        httpMetadata: { contentType: "image/webp" },
      });
      await bucket.put("private/staging/photo-1/web.webp", "web-bytes", {
        httpMetadata: { contentType: "image/webp" },
      });

      await expect(promotePhotoVariantsToPublic(bucket, "photo-1")).rejects.toBeInstanceOf(
        AppError,
      );

      try {
        await promotePhotoVariantsToPublic(bucket, "photo-1");
      } catch (error) {
        expect((error as AppError).code).toBe("STORAGE_ERROR");
        expect((error as AppError).status).toBe(500);
      }

      expect(await bucket.head("public/photos/photo-1/thumb.webp")).toBeNull();
      expect(await bucket.head("public/photos/photo-1/web.webp")).toBeNull();
      expect(await bucket.head("private/staging/photo-1/thumb.webp")).not.toBeNull();
    });

    it("rolls back earlier public copies when bucket.get() rejects on a subsequent variant", async () => {
      const bucket = new InMemoryR2Bucket({
        shouldFailGet: (key) => key === "private/staging/photo-1/web.webp",
      });

      await bucket.put("private/staging/photo-1/full.jpg", "full-bytes", {
        httpMetadata: { contentType: "image/jpeg" },
      });
      await bucket.put("private/staging/photo-1/web.webp", "web-bytes", {
        httpMetadata: { contentType: "image/webp" },
      });

      await expect(promotePhotoVariantsToPublic(bucket, "photo-1")).rejects.toMatchObject({
        code: "STORAGE_ERROR",
        status: 500,
      });

      expect(await bucket.head("public/photos/photo-1/full.jpg")).toBeNull();
      expect(await bucket.head("public/photos/photo-1/web.webp")).toBeNull();
    });

    it("rejects promotion with CONFLICT without overwriting or deleting pre-existing public keys", async () => {
      const bucket = new InMemoryR2Bucket({
        shouldFailPut: (key) => key === "public/photos/photo-1/web.webp",
      });

      await bucket.put("private/staging/photo-1/thumb.webp", "new-thumb", {
        httpMetadata: { contentType: "image/webp" },
      });
      await bucket.put("private/staging/photo-1/web.webp", "new-web", {
        httpMetadata: { contentType: "image/webp" },
      });
      await bucket.put("public/photos/photo-1/thumb.webp", "old-thumb", {
        httpMetadata: { contentType: "image/webp" },
      });

      await expect(promotePhotoVariantsToPublic(bucket, "photo-1")).rejects.toMatchObject({
        code: "CONFLICT",
        status: 409,
      });

      const preserved = await bucket.get("public/photos/photo-1/thumb.webp");
      expect(preserved).not.toBeNull();
      expect(await preserved!.text()).toBe("old-thumb");
      expect(await bucket.head("public/photos/photo-1/web.webp")).toBeNull();
    });

    it("guards concurrent destination creation with onlyIf and rolls back only keys created in the failed attempt", async () => {
      let injected = false;
      const bucket = new InMemoryR2Bucket({
        beforePut: async (key) => {
          if (!injected && key === "public/photos/photo-1/thumb.webp") {
            injected = true;
            await bucket.put("public/photos/photo-1/thumb.webp", "concurrent-thumb", {
              httpMetadata: { contentType: "image/webp" },
            });
          }
        },
      });

      await bucket.put("private/staging/photo-1/full.jpg", "full-bytes", {
        httpMetadata: { contentType: "image/jpeg" },
      });
      await bucket.put("private/staging/photo-1/thumb.webp", "new-thumb", {
        httpMetadata: { contentType: "image/webp" },
      });

      await expect(promotePhotoVariantsToPublic(bucket, "photo-1")).rejects.toMatchObject({
        code: "CONFLICT",
        status: 409,
      });

      // full.jpg created in this attempt is rolled back; concurrent thumb.webp stays intact
      expect(await bucket.head("public/photos/photo-1/full.jpg")).toBeNull();
      const concurrentThumb = await bucket.get("public/photos/photo-1/thumb.webp");
      expect(concurrentThumb).not.toBeNull();
      expect(await concurrentThumb!.text()).toBe("concurrent-thumb");
    });

    it("surfaces rollback failure metadata in STORAGE_ERROR details instead of swallowing errors", async () => {
      const bucket = new InMemoryR2Bucket({
        shouldFailPut: (key) => key === "public/photos/photo-1/web.webp",
        shouldFailDelete: () => true,
      });

      await bucket.put("private/staging/photo-1/thumb.webp", "thumb-bytes", {
        httpMetadata: { contentType: "image/webp" },
      });
      await bucket.put("private/staging/photo-1/web.webp", "web-bytes", {
        httpMetadata: { contentType: "image/webp" },
      });

      try {
        await promotePhotoVariantsToPublic(bucket, "photo-1");
        expect.unreachable("Expected promotePhotoVariantsToPublic to reject");
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        const appErr = error as AppError;
        expect(appErr.code).toBe("STORAGE_ERROR");
        expect(appErr.expose).toBe(false);
        expect(appErr.details).toMatchObject({
          rollbackFailed: true,
          orphanedPublicKeys: ["public/photos/photo-1/thumb.webp"],
        });
      }
    });

    it("enforces atomic create-if-not-exists on concurrent streamed put() calls with onlyIf", async () => {
      const bucket = new InMemoryR2Bucket();
      const makeStream = (text: string) =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(text));
            controller.close();
          },
        });

      const [first, second] = await Promise.all([
        bucket.put("public/photos/photo-1/thumb.webp", makeStream("writer-a"), {
          onlyIf: { etagDoesNotMatch: "*" },
        }),
        bucket.put("public/photos/photo-1/thumb.webp", makeStream("writer-b"), {
          onlyIf: { etagDoesNotMatch: "*" },
        }),
      ]);

      const successes = [first, second].filter((result) => result !== null);
      const nulls = [first, second].filter((result) => result === null);
      expect(successes).toHaveLength(1);
      expect(nulls).toHaveLength(1);
    });

    it("deletes only objects still owned by this attempt during rollback and preserves objects republished concurrently", async () => {
      let republished = false;
      const bucket = new InMemoryR2Bucket({
        shouldFailPut: (key) => key === "public/photos/photo-1/web.webp",
        beforePut: async (key) => {
          if (!republished && key === "public/photos/photo-1/web.webp") {
            republished = true;
            await bucket.delete("public/photos/photo-1/full.jpg");
            await bucket.put("public/photos/photo-1/full.jpg", "republished-full", {
              httpMetadata: { contentType: "image/jpeg" },
            });
          }
        },
      });

      await bucket.put("private/staging/photo-1/full.jpg", "full-bytes", {
        httpMetadata: { contentType: "image/jpeg" },
      });
      await bucket.put("private/staging/photo-1/thumb.webp", "thumb-bytes", {
        httpMetadata: { contentType: "image/webp" },
      });
      await bucket.put("private/staging/photo-1/web.webp", "web-bytes", {
        httpMetadata: { contentType: "image/webp" },
      });

      await expect(promotePhotoVariantsToPublic(bucket, "photo-1")).rejects.toMatchObject({
        code: "STORAGE_ERROR",
        status: 500,
      });

      // thumb.webp still owned by the failed attempt is rolled back
      expect(await bucket.head("public/photos/photo-1/thumb.webp")).toBeNull();
      // full.jpg replaced concurrently (new etag/version) must not be deleted
      const republishedFull = await bucket.get("public/photos/photo-1/full.jpg");
      expect(republishedFull).not.toBeNull();
      expect(await republishedFull!.text()).toBe("republished-full");
    });
  });

  describe("unpublishPhotoFromPublic, deletePhotoAssets, and deleteStagingSolveArtifact", () => {
    it("unpublishes public keys while preserving staging and invoking CDN purge", async () => {
      const bucket = new InMemoryR2Bucket();
      await bucket.put("private/staging/photo-1/thumb.webp", "thumb");
      await bucket.put("private/staging/photo-1/web.webp", "web");
      await bucket.put("public/photos/photo-1/thumb.webp", "thumb");
      await bucket.put("public/photos/photo-1/web.webp", "web");

      const cdnPurgeMock = vi.fn().mockResolvedValue({ purged: true });
      const result = await unpublishPhotoFromPublic(bucket, "photo-1", {
        cdnPurge: cdnPurgeMock,
      });

      expect(result.deletedPublicCount).toBe(2);
      expect(cdnPurgeMock).toHaveBeenCalledTimes(1);
      expect(cdnPurgeMock).toHaveBeenCalledWith("photo-1");
      expect(bucket.keys()).toEqual([
        "private/staging/photo-1/thumb.webp",
        "private/staging/photo-1/web.webp",
      ]);

      // Idempotent second unpublish still invokes CDN purge to clear any residual cache
      const retry = await unpublishPhotoFromPublic(bucket, "photo-1", {
        cdnPurge: cdnPurgeMock,
      });
      expect(retry.deletedPublicCount).toBe(0);
      expect(cdnPurgeMock).toHaveBeenCalledTimes(2);
    });

    it("deletes both public and staging objects and purges CDN on full asset deletion", async () => {
      const bucket = new InMemoryR2Bucket();
      await bucket.put("private/staging/photo-1/thumb.webp", "thumb");
      await bucket.put("private/staging/photo-1/solve.jpg", "solve");
      await bucket.put("public/photos/photo-1/thumb.webp", "thumb");
      await bucket.put("private/staging/photo-2/thumb.webp", "keep-other");

      const cdnPurgeMock = vi.fn().mockResolvedValue({ purged: true });
      const result = await deletePhotoAssets(bucket, "photo-1", {
        cdnPurge: cdnPurgeMock,
      });

      expect(result).toEqual({
        photoId: "photo-1",
        deletedPublicCount: 1,
        deletedStagingCount: 2,
        cdnPurged: true,
      });
      expect(cdnPurgeMock).toHaveBeenCalledWith("photo-1");
      expect(bucket.keys()).toEqual(["private/staging/photo-2/thumb.webp"]);

      // Idempotent deletion when no objects remain
      const second = await deletePhotoAssets(bucket, "photo-1", {
        cdnPurge: cdnPurgeMock,
      });
      expect(second.deletedPublicCount).toBe(0);
      expect(second.deletedStagingCount).toBe(0);
      expect(cdnPurgeMock).toHaveBeenCalledTimes(2);
    });

    it("deletes only private/staging/<photoId>/solve.jpg without touching other staging variants", async () => {
      const bucket = new InMemoryR2Bucket();
      await bucket.put("private/staging/photo-1/thumb.webp", "thumb");
      await bucket.put("private/staging/photo-1/web.webp", "web");
      await bucket.put("private/staging/photo-1/full.jpg", "full");
      await bucket.put("private/staging/photo-1/solve.jpg", "solve");

      await deleteStagingSolveArtifact(bucket, "photo-1");

      expect(bucket.keys()).toEqual([
        "private/staging/photo-1/full.jpg",
        "private/staging/photo-1/thumb.webp",
        "private/staging/photo-1/web.webp",
      ]);

      // Idempotent if solve.jpg is already absent
      await expect(deleteStagingSolveArtifact(bucket, "photo-1")).resolves.toBeUndefined();
    });
  });
});
