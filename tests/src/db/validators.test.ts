import { describe, expect, it } from "vitest";
import {
  createPhotoInputSchema,
  decDegSchema,
  photoVariantInputSchema,
  r2KeySchema,
  raDegSchema,
  slugSchema,
} from "@/db/validators";

describe("database input validators", () => {
  it("validates URL slugs", () => {
    expect(slugSchema.safeParse("galaxia-de-andromeda-m31").success).toBe(true);
    expect(slugSchema.safeParse("M31_Andromeda").success).toBe(false);
    expect(slugSchema.safeParse("-leading-dash").success).toBe(false);
    expect(slugSchema.safeParse("").success).toBe(false);
  });

  it("enforces safe R2 prefixes and blocks traversal", () => {
    expect(r2KeySchema.safeParse("private/staging/photo-1/web.webp").success).toBe(true);
    expect(r2KeySchema.safeParse("public/photos/photo-1/thumb.webp").success).toBe(true);
    expect(r2KeySchema.safeParse("/public/photos/photo-1/thumb.webp").success).toBe(false);
    expect(r2KeySchema.safeParse("private/staging/../secret/key").success).toBe(false);
    expect(r2KeySchema.safeParse("masters/capture.fits").success).toBe(false);
  });

  it("validates astronomical coordinate bounds", () => {
    expect(raDegSchema.safeParse(0).success).toBe(true);
    expect(raDegSchema.safeParse(359.99).success).toBe(true);
    expect(raDegSchema.safeParse(360).success).toBe(false);
    expect(raDegSchema.safeParse(-1).success).toBe(false);

    expect(decDegSchema.safeParse(-90).success).toBe(true);
    expect(decDegSchema.safeParse(90).success).toBe(true);
    expect(decDegSchema.safeParse(-90.1).success).toBe(false);
    expect(decDegSchema.safeParse(90.1).success).toBe(false);
  });

  it("accepts valid photo and variant payloads and rejects invalid status or mime", () => {
    const parsedPhoto = createPhotoInputSchema.safeParse({
      id: "photo-1",
      slug: "nebulosa-orion-m42",
      title: "Nebulosa de Orión (M42)",
      status: "draft",
      capturedAt: "2026-11-20T21:15:00+01:00",
      publishedAt: "2026-11-20T23:00:00+02:00",
      raDeg: 83.82,
      decDeg: -5.39,
    });

    expect(parsedPhoto.success).toBe(true);
    if (parsedPhoto.success) {
      expect(parsedPhoto.data.capturedAt).toBe("2026-11-20T20:15:00.000Z");
      expect(parsedPhoto.data.publishedAt).toBe("2026-11-20T21:00:00.000Z");
    }

    expect(
      createPhotoInputSchema.safeParse({
        id: "photo-bad-date",
        slug: "fecha-invalida",
        title: "Fecha inválida",
        publishedAt: "not-a-timestamp",
      }).success,
    ).toBe(false);

    expect(
      photoVariantInputSchema.safeParse({
        id: "var-1",
        photoId: "photo-1",
        kind: "web",
        r2Key: "private/staging/photo-1/web.webp",
        mimeType: "image/webp",
        sizeBytes: 102400,
      }).success,
    ).toBe(true);

    expect(
      photoVariantInputSchema.safeParse({
        id: "var-bad",
        photoId: "photo-1",
        kind: "master",
        r2Key: "private/staging/photo-1/master.fits",
        mimeType: "application/fits",
        sizeBytes: 102400,
      }).success,
    ).toBe(false);
  });
});
