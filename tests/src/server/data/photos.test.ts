// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyDrizzleMigrations, createInMemoryD1 } from "@tests/helpers/d1-sqlite";
import { createDb } from "@/db";
import { buildOpenNgcSeedSql, parseOpenNgcCsv } from "@/db/openngc";
import { detectedObjects, equipmentProfiles, photos, photoVariants } from "@/db/schema";
import {
  fetchPublishedPhotoDetail,
  fetchPublishedPhotoFacets,
  fetchPublishedPhotosPage,
} from "@/server/data/photos";

function setupSeededDb() {
  const { sqlite, d1 } = createInMemoryD1();
  applyDrizzleMigrations(sqlite, path.resolve(process.cwd(), "drizzle"));
  const fixturePath = path.resolve(process.cwd(), "tests/fixtures/openngc-sample.csv");
  const csv = fs.readFileSync(fixturePath, "utf8");
  sqlite.exec(buildOpenNgcSeedSql(parseOpenNgcCsv(csv), 5));
  return createDb(d1);
}

describe("public photos DAL", () => {
  it("returns published cards with HTTPS R2 CDN URLs and strips private/solve variants", async () => {
    const db = setupSeededDb();

    await db.insert(equipmentProfiles).values({
      id: "rig-1",
      name: "Askar FRA400",
      telescope: "Askar FRA400",
      camera: "ASI2600MC",
      focalLengthMm: 400,
      apertureMm: 72,
    });

    await db.insert(photos).values([
      {
        id: "photo-1",
        slug: "andromeda-m31",
        title: "Galaxia de Andrómeda",
        description: "Mosaico en banda ancha",
        status: "published",
        publishedAt: "2026-12-01T21:00:00Z",
        exposureTotalSeconds: 14400,
        subframeCount: 48,
        subframeSeconds: 300,
        isoOrGain: "Gain 100",
        sensorTempC: -10,
        filtersSummary: "UV/IR Cut",
        equipmentProfileId: "rig-1",
        raDeg: 10.6847,
        decDeg: 41.2689,
        fovWidthDeg: 3.1,
        fovHeightDeg: 2.1,
        pixelScaleArcsec: 1.94,
        orientationDeg: 35.2,
      },
      {
        id: "photo-draft",
        slug: "andromeda-borrador",
        title: "Andrómeda en pruebas",
        status: "draft",
        publishedAt: "2026-12-02T21:00:00Z",
      },
    ]);

    await db.insert(photoVariants).values([
      {
        id: "v-thumb",
        photoId: "photo-1",
        kind: "thumb",
        r2Key: "public/photos/photo-1/thumb.webp",
        mimeType: "image/webp",
        width: 800,
        height: 533,
        sizeBytes: 42000,
      },
      {
        id: "v-web",
        photoId: "photo-1",
        kind: "web",
        r2Key: "public/photos/photo-1/web.webp",
        mimeType: "image/webp",
        width: 2400,
        height: 1600,
        sizeBytes: 340000,
      },
      {
        id: "v-solve",
        photoId: "photo-1",
        kind: "solve",
        r2Key: "private/staging/photo-1/solve.jpg",
        mimeType: "image/jpeg",
        width: 2000,
        height: 1333,
        sizeBytes: 210000,
      },
      {
        id: "v-draft-web",
        photoId: "photo-draft",
        kind: "web",
        r2Key: "private/staging/photo-draft/web.webp",
        mimeType: "image/webp",
        width: 2400,
        height: 1600,
        sizeBytes: 320000,
      },
    ]);

    await db.insert(detectedObjects).values({
      id: "det-1",
      photoId: "photo-1",
      catalogObjectId: "NGC0224",
      rawLabel: "M31",
      pixelX: 1200,
      pixelY: 800,
      raDeg: 10.684,
      decDeg: 41.269,
      confidence: 0.99,
      source: "astrometry",
    });

    const page = await fetchPublishedPhotosPage(db, "https://cdn-dev.polaris.andypr.dev", {
      limit: 24,
    });

    expect(page.nextCursor).toBeNull();
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      slug: "andromeda-m31",
      primaryObjectLabel: "M31",
      primaryCategory: "galaxias",
      constellations: ["And"],
      thumbVariant: {
        kind: "thumb",
        url: "https://cdn-dev.polaris.andypr.dev/public/photos/photo-1/thumb.webp",
      },
      webVariant: {
        kind: "web",
        url: "https://cdn-dev.polaris.andypr.dev/public/photos/photo-1/web.webp",
      },
    });

    const detail = await fetchPublishedPhotoDetail(
      db,
      "https://cdn-dev.polaris.andypr.dev",
      "andromeda-m31",
    );
    expect(detail).not.toBeNull();
    expect(detail?.variants.map((v) => v.kind)).toEqual(["thumb", "web"]);
    expect(detail?.equipment?.name).toBe("Askar FRA400");
    expect(detail?.detectedObjects[0]?.catalogObject?.constellationName).toBe("Andrómeda");

    expect(
      await fetchPublishedPhotoDetail(
        db,
        "https://cdn-dev.polaris.andypr.dev",
        "andromeda-borrador",
      ),
    ).toBeNull();

    const facets = await fetchPublishedPhotoFacets(db);
    expect(facets.constellations).toEqual([{ code: "And", name: "Andrómeda" }]);
    expect(facets.categories).toEqual(["cielo-profundo", "galaxias"]);
  });
});
