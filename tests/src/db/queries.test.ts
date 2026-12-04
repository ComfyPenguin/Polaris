// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { applyDrizzleMigrations, createInMemoryD1 } from "@tests/helpers/d1-sqlite";
import { createDb } from "@/db";
import { buildOpenNgcSeedSql, parseOpenNgcCsv } from "@/db/openngc";
import {
  findCatalogObjectByDesignation,
  getPublishedPhotoBySlug,
  listPublishedPhotos,
  searchCatalogObjects,
} from "@/db/queries";
import {
  catalogObjects,
  detectedObjects,
  equipmentProfiles,
  photos,
  photoVariants,
} from "@/db/schema";

function setupSeededTestDb() {
  const { sqlite, d1 } = createInMemoryD1();
  applyDrizzleMigrations(sqlite, path.resolve(process.cwd(), "drizzle"));
  const fixturePath = path.resolve(process.cwd(), "tests/fixtures/openngc-sample.csv");
  const csv = fs.readFileSync(fixturePath, "utf8");
  const seedSql = buildOpenNgcSeedSql(parseOpenNgcCsv(csv), 4);
  sqlite.exec(seedSql);
  return { sqlite, db: createDb(d1) };
}

describe("D1 Drizzle schema, OpenNGC seeding, and queries", () => {
  it("applies migrations cleanly and executes OpenNGC seed idempotently", () => {
    const { sqlite } = setupSeededTestDb();

    const firstCountRow = sqlite.prepare("SELECT COUNT(*) AS count FROM catalog_objects").get() as {
      count: number;
    };
    expect(firstCountRow.count).toBe(10);

    const fixturePath = path.resolve(process.cwd(), "tests/fixtures/openngc-sample.csv");
    const seedSql = buildOpenNgcSeedSql(parseOpenNgcCsv(fs.readFileSync(fixturePath, "utf8")), 4);
    sqlite.exec(seedSql);

    const secondCountRow = sqlite
      .prepare("SELECT COUNT(*) AS count FROM catalog_objects")
      .get() as { count: number };
    expect(secondCountRow.count).toBe(10);
  });

  it("looks up catalog objects by normalized Messier, NGC, IC, and Barnard designations", async () => {
    const { db } = setupSeededTestDb();

    expect((await findCatalogObjectByDesignation(db, "M31"))?.designation).toBe("NGC0224");
    expect((await findCatalogObjectByDesignation(db, "m 31"))?.designation).toBe("NGC0224");
    expect((await findCatalogObjectByDesignation(db, "NGC 224"))?.commonName).toBe(
      "Andromeda Galaxy",
    );
    expect((await findCatalogObjectByDesignation(db, "IC 434"))?.constellation).toBe("Ori");
    expect((await findCatalogObjectByDesignation(db, "b33"))?.commonName).toBe("Horsehead Nebula");
    expect((await findCatalogObjectByDesignation(db, "M 045"))?.commonName).toBe("Pleiades");
    expect(await findCatalogObjectByDesignation(db, "NGC99999")).toBeNull();

    // Ensure primary designation wins over a row that only carries a cross-reference
    await db.insert(catalogObjects).values([
      {
        id: "NGC0999",
        designation: "NGC0999",
        ngc: "NGC888",
        objectType: "G",
        searchText: "ngc0999 ngc888",
        source: "openngc",
      },
      {
        id: "NGC0888",
        designation: "NGC0888",
        ngc: "NGC888",
        objectType: "G",
        searchText: "ngc0888",
        source: "openngc",
      },
    ]);
    expect((await findCatalogObjectByDesignation(db, "NGC 888"))?.designation).toBe("NGC0888");
  });

  it("searches catalog objects safely with filters and escapes LIKE wildcards", async () => {
    const { db } = setupSeededTestDb();

    const orionNebulae = await searchCatalogObjects(db, {
      query: "Orion",
      constellation: "Ori",
    });
    expect(orionNebulae.map((item) => item.designation)).toContain("NGC1976");

    const barnardZeroPadded = await searchCatalogObjects(db, { query: "B 00033" });
    expect(barnardZeroPadded[0]?.designation).toBe("B033");

    const barnard = await searchCatalogObjects(db, { query: "Barnard's" });
    expect(barnard.map((item) => item.designation)).toEqual(["NGC6822"]);

    const h2 = await searchCatalogObjects(db, { objectType: "HII", constellation: "Cyg" });
    expect(h2.map((item) => item.designation)).toEqual(["NGC7000"]);

    const wildcardAttempt = await searchCatalogObjects(db, { query: "%" });
    expect(wildcardAttempt).toEqual([]);
  });

  it("exposes strictly published photos ordered chronologically and cascades deletes cleanly", async () => {
    const { db } = setupSeededTestDb();

    await db.insert(equipmentProfiles).values({
      id: "rig-1",
      name: "Askar FRA400 + ASI2600MC",
      telescope: "Askar FRA400",
      camera: "ZWO ASI2600MC Pro",
      focalLengthMm: 400,
    });

    await db.insert(photos).values([
      {
        id: "photo-pub",
        slug: "galaxia-andromeda-m31",
        title: "Galaxia de Andrómeda (M31)",
        status: "published",
        publishedAt: "2026-11-20T22:00:00Z",
        equipmentProfileId: "rig-1",
        raDeg: 10.68,
        decDeg: 41.27,
      },
      {
        id: "photo-pub-earlier-instant",
        slug: "nebulosa-corazon-offset",
        title: "Nebulosa del Corazón",
        status: "published",
        // 23:00+02:00 equals 21:00 UTC, so it must sort AFTER 22:00Z despite lexical comparison
        publishedAt: "2026-11-20T23:00:00+02:00",
      },
      {
        id: "photo-draft",
        slug: "nebulosa-norteamerica-borrador",
        title: "Nebulosa Norteamérica (Borrador)",
        status: "draft",
      },
      {
        id: "photo-proc",
        slug: "orion-en-proceso",
        title: "Orión en proceso",
        status: "processing",
      },
      {
        id: "photo-del",
        slug: "retirando-captura",
        title: "Retirando captura",
        status: "deleting",
      },
    ]);

    await db.insert(photoVariants).values([
      {
        id: "v-pub-web",
        photoId: "photo-pub",
        kind: "web",
        r2Key: "public/photos/photo-pub/web.webp",
        mimeType: "image/webp",
        sizeBytes: 512000,
      },
      {
        id: "v-pub-solve",
        photoId: "photo-pub",
        kind: "solve",
        r2Key: "private/staging/photo-pub/solve.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 120000,
      },
    ]);

    await db.insert(detectedObjects).values({
      id: "det-1",
      photoId: "photo-pub",
      catalogObjectId: "NGC0224",
      rawLabel: "M31",
      raDeg: 10.684,
      decDeg: 41.269,
      source: "astrometry",
    });

    const published = await listPublishedPhotos(db);
    expect(published.map((p) => p.slug)).toEqual([
      "galaxia-andromeda-m31",
      "nebulosa-corazon-offset",
    ]);
    expect(published[0]?.variants.map((v) => v.kind)).toEqual(["web"]);

    const detail = await getPublishedPhotoBySlug(db, "galaxia-andromeda-m31");
    expect(detail?.equipmentProfile?.name).toBe("Askar FRA400 + ASI2600MC");
    expect(detail?.detectedObjects[0]?.catalogObject?.commonName).toBe("Andromeda Galaxy");

    expect(await getPublishedPhotoBySlug(db, "nebulosa-norteamerica-borrador")).toBeNull();
    expect(await getPublishedPhotoBySlug(db, "orion-en-proceso")).toBeNull();
    expect(await getPublishedPhotoBySlug(db, "retirando-captura")).toBeNull();

    await db.delete(photos).where(eq(photos.id, "photo-pub"));
    expect(await db.select().from(photoVariants)).toHaveLength(0);
    expect(await db.select().from(detectedObjects)).toHaveLength(0);
    expect(await db.select().from(catalogObjects)).toHaveLength(10);
  });
});
