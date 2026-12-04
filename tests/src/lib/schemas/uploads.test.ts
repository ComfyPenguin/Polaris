import { describe, expect, it } from "vitest";
import {
  ALLOWED_MIME_BY_VARIANT,
  MAX_SIZE_BYTES_BY_VARIANT,
  PRESIGN_DEFAULT_TTL_SECONDS,
  PRESIGN_MAX_TTL_SECONDS,
  PRESIGN_MIN_TTL_SECONDS,
  R2_PRIVATE_STAGING_PREFIX,
  R2_PUBLIC_PHOTOS_PREFIX,
  photoIdSchema,
  presignBatchUploadRequestSchema,
  presignUploadRequestSchema,
  privateStagingKeySchema,
  publicPhotoKeySchema,
} from "@/lib/schemas/uploads";

const MIB = 1024 * 1024;

describe("uploads schemas and R2 constraints", () => {
  it("exports expected prefix and limit constants", () => {
    expect(R2_PRIVATE_STAGING_PREFIX).toBe("private/staging");
    expect(R2_PUBLIC_PHOTOS_PREFIX).toBe("public/photos");
    expect(MAX_SIZE_BYTES_BY_VARIANT.thumb).toBe(2 * MIB);
    expect(MAX_SIZE_BYTES_BY_VARIANT.solve).toBe(5 * MIB);
    expect(MAX_SIZE_BYTES_BY_VARIANT.web).toBe(15 * MIB);
    expect(MAX_SIZE_BYTES_BY_VARIANT.full).toBe(50 * MIB);
    expect(ALLOWED_MIME_BY_VARIANT.thumb).toEqual(["image/webp"]);
    expect(ALLOWED_MIME_BY_VARIANT.web).toEqual(["image/webp"]);
    expect(ALLOWED_MIME_BY_VARIANT.solve).toEqual(["image/jpeg"]);
    expect(ALLOWED_MIME_BY_VARIANT.full).toEqual([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/tiff",
    ]);
    expect(PRESIGN_MIN_TTL_SECONDS).toBe(30);
    expect(PRESIGN_DEFAULT_TTL_SECONDS).toBe(300);
    expect(PRESIGN_MAX_TTL_SECONDS).toBe(900);
  });

  describe("photoIdSchema", () => {
    it("accepts valid identifiers including UUIDs and alphanumeric hyphens/underscores", () => {
      expect(photoIdSchema.safeParse("photo-1").success).toBe(true);
      expect(photoIdSchema.safeParse("550e8400-e29b-41d4-a716-446655440000").success).toBe(true);
      expect(photoIdSchema.safeParse("M42_orion_2026").success).toBe(true);
      expect(photoIdSchema.safeParse("a".repeat(64)).success).toBe(true);
    });

    it("rejects traversal, slashes, spaces, empty strings, leading hyphens, and >64 chars", () => {
      expect(photoIdSchema.safeParse("").success).toBe(false);
      expect(photoIdSchema.safeParse("   ").success).toBe(false);
      expect(photoIdSchema.safeParse("-leading-dash").success).toBe(false);
      expect(photoIdSchema.safeParse("_leading-underscore").success).toBe(false);
      expect(photoIdSchema.safeParse("photo/1").success).toBe(false);
      expect(photoIdSchema.safeParse("..").success).toBe(false);
      expect(photoIdSchema.safeParse("photo..1").success).toBe(false);
      expect(photoIdSchema.safeParse("photo 1").success).toBe(false);
      expect(photoIdSchema.safeParse("a".repeat(65)).success).toBe(false);
    });
  });

  describe("presignUploadRequestSchema", () => {
    it("accepts valid variant, MIME type, size bounds, and defaults expiresInSeconds to 300", () => {
      const thumb = presignUploadRequestSchema.safeParse({
        photoId: "photo-1",
        variant: "thumb",
        mimeType: "image/webp",
        sizeBytes: 2 * MIB,
      });
      expect(thumb.success).toBe(true);
      if (thumb.success) {
        expect(thumb.data.expiresInSeconds).toBe(300);
      }

      expect(
        presignUploadRequestSchema.safeParse({
          photoId: "photo-1",
          variant: "web",
          mimeType: "image/webp",
          sizeBytes: 15 * MIB,
          expiresInSeconds: 30,
        }).success,
      ).toBe(true);

      expect(
        presignUploadRequestSchema.safeParse({
          photoId: "photo-1",
          variant: "solve",
          mimeType: "image/jpeg",
          sizeBytes: 5 * MIB,
          expiresInSeconds: 900,
        }).success,
      ).toBe(true);

      for (const mimeType of ["image/jpeg", "image/png", "image/webp", "image/tiff"]) {
        expect(
          presignUploadRequestSchema.safeParse({
            photoId: "photo-1",
            variant: "full",
            mimeType,
            sizeBytes: 50 * MIB,
          }).success,
        ).toBe(true);
      }
    });

    it("rejects disallowed MIME types per variant and forbidden formats", () => {
      const invalidPairs = [
        { variant: "thumb", mimeType: "image/jpeg" },
        { variant: "web", mimeType: "image/jpeg" },
        { variant: "solve", mimeType: "image/webp" },
        { variant: "full", mimeType: "application/fits" },
        { variant: "full", mimeType: "image/svg+xml" },
        { variant: "full", mimeType: "text/html" },
      ];

      for (const pair of invalidPairs) {
        expect(
          presignUploadRequestSchema.safeParse({
            photoId: "photo-1",
            ...pair,
            sizeBytes: 1024,
          }).success,
        ).toBe(false);
      }
    });

    it("rejects non-positive, non-integer, or oversized files per variant", () => {
      expect(
        presignUploadRequestSchema.safeParse({
          photoId: "photo-1",
          variant: "thumb",
          mimeType: "image/webp",
          sizeBytes: 0,
        }).success,
      ).toBe(false);

      expect(
        presignUploadRequestSchema.safeParse({
          photoId: "photo-1",
          variant: "thumb",
          mimeType: "image/webp",
          sizeBytes: -10,
        }).success,
      ).toBe(false);

      expect(
        presignUploadRequestSchema.safeParse({
          photoId: "photo-1",
          variant: "thumb",
          mimeType: "image/webp",
          sizeBytes: 1024.5,
        }).success,
      ).toBe(false);

      const oversized = [
        { variant: "thumb", mimeType: "image/webp", sizeBytes: 2 * MIB + 1 },
        { variant: "solve", mimeType: "image/jpeg", sizeBytes: 5 * MIB + 1 },
        { variant: "web", mimeType: "image/webp", sizeBytes: 15 * MIB + 1 },
        { variant: "full", mimeType: "image/tiff", sizeBytes: 50 * MIB + 1 },
      ];

      for (const item of oversized) {
        expect(
          presignUploadRequestSchema.safeParse({
            photoId: "photo-1",
            ...item,
          }).success,
        ).toBe(false);
      }
    });

    it("rejects TTL outside [30, 900]", () => {
      expect(
        presignUploadRequestSchema.safeParse({
          photoId: "photo-1",
          variant: "thumb",
          mimeType: "image/webp",
          sizeBytes: 1024,
          expiresInSeconds: 29,
        }).success,
      ).toBe(false);

      expect(
        presignUploadRequestSchema.safeParse({
          photoId: "photo-1",
          variant: "thumb",
          mimeType: "image/webp",
          sizeBytes: 1024,
          expiresInSeconds: 901,
        }).success,
      ).toBe(false);
    });
  });

  describe("presignBatchUploadRequestSchema", () => {
    it("accepts 1 to 4 unique variants and rejects empty, >4, or duplicate variants", () => {
      const validBatch = presignBatchUploadRequestSchema.safeParse({
        photoId: "photo-42",
        files: [
          { variant: "thumb", mimeType: "image/webp", sizeBytes: 100_000 },
          { variant: "web", mimeType: "image/webp", sizeBytes: 1_000_000 },
          { variant: "solve", mimeType: "image/jpeg", sizeBytes: 500_000 },
          { variant: "full", mimeType: "image/png", sizeBytes: 10_000_000 },
        ],
      });
      expect(validBatch.success).toBe(true);
      if (validBatch.success) {
        expect(validBatch.data.expiresInSeconds).toBe(300);
      }

      expect(
        presignBatchUploadRequestSchema.safeParse({
          photoId: "photo-42",
          files: [],
        }).success,
      ).toBe(false);

      expect(
        presignBatchUploadRequestSchema.safeParse({
          photoId: "photo-42",
          files: [
            { variant: "thumb", mimeType: "image/webp", sizeBytes: 100 },
            { variant: "thumb", mimeType: "image/webp", sizeBytes: 200 },
          ],
        }).success,
      ).toBe(false);

      expect(
        presignBatchUploadRequestSchema.safeParse({
          photoId: "photo-42",
          files: [
            { variant: "thumb", mimeType: "image/webp", sizeBytes: 100 },
            { variant: "web", mimeType: "image/webp", sizeBytes: 100 },
            { variant: "solve", mimeType: "image/jpeg", sizeBytes: 100 },
            { variant: "full", mimeType: "image/jpeg", sizeBytes: 100 },
            { variant: "full", mimeType: "image/png", sizeBytes: 100 },
          ],
        }).success,
      ).toBe(false);
    });
  });

  describe("canonical R2 key schemas", () => {
    it("validates private staging keys strictly", () => {
      expect(privateStagingKeySchema.safeParse("private/staging/photo-1/thumb.webp").success).toBe(
        true,
      );
      expect(privateStagingKeySchema.safeParse("private/staging/photo-1/web.webp").success).toBe(
        true,
      );
      expect(privateStagingKeySchema.safeParse("private/staging/photo-1/solve.jpg").success).toBe(
        true,
      );
      expect(privateStagingKeySchema.safeParse("private/staging/photo-1/full.tif").success).toBe(
        true,
      );

      expect(privateStagingKeySchema.safeParse("public/photos/photo-1/web.webp").success).toBe(
        false,
      );
      expect(privateStagingKeySchema.safeParse("/private/staging/photo-1/web.webp").success).toBe(
        false,
      );
      expect(privateStagingKeySchema.safeParse("private/staging/../photo-1/web.webp").success).toBe(
        false,
      );
      expect(
        privateStagingKeySchema.safeParse("private/staging/photo-1/arbitrary.png").success,
      ).toBe(false);
    });

    it("validates public photo keys and rejects solve.jpg, arbitrary prefixes, and traversal", () => {
      expect(publicPhotoKeySchema.safeParse("public/photos/photo-1/thumb.webp").success).toBe(true);
      expect(publicPhotoKeySchema.safeParse("public/photos/photo-1/web.webp").success).toBe(true);
      expect(publicPhotoKeySchema.safeParse("public/photos/photo-1/full.jpg").success).toBe(true);
      expect(publicPhotoKeySchema.safeParse("public/photos/photo-1/full.png").success).toBe(true);
      expect(publicPhotoKeySchema.safeParse("public/photos/photo-1/full.webp").success).toBe(true);
      expect(publicPhotoKeySchema.safeParse("public/photos/photo-1/full.tif").success).toBe(true);

      expect(publicPhotoKeySchema.safeParse("public/photos/photo-1/solve.jpg").success).toBe(false);
      expect(publicPhotoKeySchema.safeParse("private/staging/photo-1/web.webp").success).toBe(
        false,
      );
      expect(publicPhotoKeySchema.safeParse("/public/photos/photo-1/web.webp").success).toBe(false);
      expect(publicPhotoKeySchema.safeParse("public/photos/../photo-1/web.webp").success).toBe(
        false,
      );
      expect(publicPhotoKeySchema.safeParse("arbitrary/photo-1/web.webp").success).toBe(false);
    });
  });
});
