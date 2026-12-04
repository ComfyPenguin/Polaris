import { describe, expect, it } from "vitest";
import type { R2S3Config } from "@/server/env";
import { AppError } from "@/server/errors";
import {
  createPresignedUploadBatch,
  createPresignedUploadUrl,
  createR2S3Client,
} from "@/server/r2/presign";

const MIB = 1024 * 1024;

const TEST_R2_CONFIG: R2S3Config = {
  accountId: "testr2account1234",
  accessKeyId: "test-r2-access-key",
  secretAccessKey: "test-r2-secret-key",
  bucketName: "polaris-dev",
  publicBaseUrl: "https://cdn-dev.polaris.andypr.dev",
};

describe("R2 S3 client and presigned upload URLs", () => {
  it("generates an offline SigV4 presigned PUT URL scoped to private/staging/<photoId>/", async () => {
    const fixedNow = new Date("2026-12-03T18:00:00.000Z");

    const result = await createPresignedUploadUrl(
      {
        photoId: "m42-orion-1",
        variant: "web",
        mimeType: "image/webp",
        sizeBytes: 2_450_000,
      },
      TEST_R2_CONFIG,
      { now: fixedNow },
    );

    expect(result.variant).toBe("web");
    expect(result.key).toBe("private/staging/m42-orion-1/web.webp");
    expect(result.method).toBe("PUT");
    expect(result.headers).toEqual({ "Content-Type": "image/webp" });
    expect(result.contentLength).toBe(2_450_000);
    expect(result.expiresAt).toBe("2026-12-03T18:05:00.000Z");

    const parsedUrl = new URL(result.url);
    expect(parsedUrl.protocol).toBe("https:");
    expect(parsedUrl.hostname).toContain("testr2account1234.r2.cloudflarestorage.com");
    expect(parsedUrl.pathname).toContain("/private/staging/m42-orion-1/web.webp");
    expect(parsedUrl.pathname).not.toContain("/public/photos/");

    expect(parsedUrl.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(parsedUrl.searchParams.get("X-Amz-Credential")).toContain("/auto/s3/aws4_request");
    expect(parsedUrl.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(parsedUrl.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);

    const signedHeaders = (parsedUrl.searchParams.get("X-Amz-SignedHeaders") ?? "")
      .split(";")
      .sort();
    expect(signedHeaders).toEqual(
      expect.arrayContaining(["content-length", "content-type", "host"]),
    );
    expect(parsedUrl.searchParams.has("x-amz-sdk-checksum-algorithm")).toBe(false);
    expect(parsedUrl.searchParams.has("x-amz-checksum-crc32")).toBe(false);
  });

  it("supports custom TTL and presigns batches for multiple variants", async () => {
    const fixedNow = new Date("2026-12-03T18:00:00.000Z");

    const batch = await createPresignedUploadBatch(
      {
        photoId: "m31-andromeda",
        expiresInSeconds: 600,
        files: [
          { variant: "thumb", mimeType: "image/webp", sizeBytes: 120_000 },
          { variant: "web", mimeType: "image/webp", sizeBytes: 1_800_000 },
          { variant: "solve", mimeType: "image/jpeg", sizeBytes: 420_000 },
          { variant: "full", mimeType: "image/tiff", sizeBytes: 32_000_000 },
        ],
      },
      TEST_R2_CONFIG,
      { now: fixedNow },
    );

    expect(batch.photoId).toBe("m31-andromeda");
    expect(batch.uploads).toHaveLength(4);
    expect(batch.uploads.map((item) => item.key)).toEqual([
      "private/staging/m31-andromeda/thumb.webp",
      "private/staging/m31-andromeda/web.webp",
      "private/staging/m31-andromeda/solve.jpg",
      "private/staging/m31-andromeda/full.tif",
    ]);

    for (const item of batch.uploads) {
      const url = new URL(item.url);
      expect(url.searchParams.get("X-Amz-Expires")).toBe("600");
      expect(item.expiresAt).toBe("2026-12-03T18:10:00.000Z");
    }
  });

  it("supports custom local endpoint and forcePathStyle without global shared state", async () => {
    const clientA = createR2S3Client(TEST_R2_CONFIG, {
      endpoint: "http://localhost:8787/cdn-cgi/local/r2/s3",
      forcePathStyle: true,
    });
    const clientB = createR2S3Client(TEST_R2_CONFIG);
    expect(clientA).not.toBe(clientB);

    const localUpload = await createPresignedUploadUrl(
      {
        photoId: "local-test-1",
        variant: "thumb",
        mimeType: "image/webp",
        sizeBytes: 64_000,
      },
      TEST_R2_CONFIG,
      {
        endpoint: "http://localhost:8787/cdn-cgi/local/r2/s3",
        forcePathStyle: true,
      },
    );

    const parsed = new URL(localUpload.url);
    expect(parsed.origin).toBe("http://localhost:8787");
    expect(parsed.pathname).toBe(
      "/cdn-cgi/local/r2/s3/polaris-dev/private/staging/local-test-1/thumb.webp",
    );
  });

  it("rejects invalid photoId, disallowed MIME, oversized files, invalid TTL, and bad batches with VALIDATION_ERROR", async () => {
    const invalidCases: Array<Record<string, unknown>> = [
      { photoId: "../escape", variant: "thumb", mimeType: "image/webp", sizeBytes: 1000 },
      { photoId: "a/b", variant: "thumb", mimeType: "image/webp", sizeBytes: 1000 },
      { photoId: "", variant: "thumb", mimeType: "image/webp", sizeBytes: 1000 },
      { photoId: "photo-1", variant: "full", mimeType: "application/fits", sizeBytes: 1000 },
      { photoId: "photo-1", variant: "full", mimeType: "image/svg+xml", sizeBytes: 1000 },
      { photoId: "photo-1", variant: "thumb", mimeType: "image/jpeg", sizeBytes: 1000 },
      { photoId: "photo-1", variant: "solve", mimeType: "image/webp", sizeBytes: 1000 },
      { photoId: "photo-1", variant: "thumb", mimeType: "image/webp", sizeBytes: 2 * MIB + 1 },
      { photoId: "photo-1", variant: "solve", mimeType: "image/jpeg", sizeBytes: 5 * MIB + 1 },
      { photoId: "photo-1", variant: "web", mimeType: "image/webp", sizeBytes: 15 * MIB + 1 },
      { photoId: "photo-1", variant: "full", mimeType: "image/jpeg", sizeBytes: 50 * MIB + 1 },
      { photoId: "photo-1", variant: "thumb", mimeType: "image/webp", sizeBytes: 0 },
      {
        photoId: "photo-1",
        variant: "thumb",
        mimeType: "image/webp",
        sizeBytes: 1000,
        expiresInSeconds: 29,
      },
      {
        photoId: "photo-1",
        variant: "thumb",
        mimeType: "image/webp",
        sizeBytes: 1000,
        expiresInSeconds: 901,
      },
    ];

    for (const payload of invalidCases) {
      await expect(
        createPresignedUploadUrl(
          payload as Parameters<typeof createPresignedUploadUrl>[0],
          TEST_R2_CONFIG,
        ),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        status: 400,
      });
    }

    await expect(
      createPresignedUploadBatch({ photoId: "photo-1", files: [] }, TEST_R2_CONFIG),
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      createPresignedUploadBatch(
        {
          photoId: "photo-1",
          files: [
            { variant: "web", mimeType: "image/webp", sizeBytes: 1024 },
            { variant: "web", mimeType: "image/webp", sizeBytes: 2048 },
          ],
        },
        TEST_R2_CONFIG,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 400,
    });
  });
});
