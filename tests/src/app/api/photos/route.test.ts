// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyDrizzleMigrations, createInMemoryD1 } from "@tests/helpers/d1-sqlite";
import { createDb, type PolarisDb } from "@/db";
import { buildOpenNgcSeedSql, parseOpenNgcCsv } from "@/db/openngc";
import { detectedObjects, photos, photoVariants } from "@/db/schema";

let activeDb: PolarisDb;

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  return {
    ...actual,
    getDb: vi.fn(async () => activeDb),
  };
});

vi.mock("@/server/env", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/env")>();
  return {
    ...actual,
    getPublicCdnBaseUrl: vi.fn(async () => "https://cdn-dev.polaris.andypr.dev"),
  };
});

async function seedFixtures() {
  const { sqlite, d1 } = createInMemoryD1();
  applyDrizzleMigrations(sqlite, path.resolve(process.cwd(), "drizzle"));
  const csv = fs.readFileSync(
    path.resolve(process.cwd(), "tests/fixtures/openngc-sample.csv"),
    "utf8",
  );
  sqlite.exec(buildOpenNgcSeedSql(parseOpenNgcCsv(csv), 5));
  activeDb = createDb(d1);

  await activeDb.insert(photos).values([
    {
      id: "photo-m31",
      slug: "andromeda-m31",
      title: "Galaxia de Andrómeda",
      status: "published",
      publishedAt: "2026-12-03T20:00:00Z",
    },
    {
      id: "photo-ngc7000",
      slug: "nebulosa-norteamerica",
      title: "Nebulosa Norteamérica",
      status: "published",
      publishedAt: "2026-12-02T20:00:00Z",
    },
    {
      id: "photo-draft",
      slug: "orion-borrador",
      title: "Orión en borrador",
      status: "draft",
      publishedAt: "2026-12-04T20:00:00Z",
    },
  ]);

  await activeDb.insert(photoVariants).values([
    {
      id: "v-m31-thumb",
      photoId: "photo-m31",
      kind: "thumb",
      r2Key: "public/photos/photo-m31/thumb.webp",
      mimeType: "image/webp",
      sizeBytes: 42000,
    },
    {
      id: "v-m31-solve",
      photoId: "photo-m31",
      kind: "solve",
      r2Key: "private/staging/photo-m31/solve.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 120000,
    },
  ]);

  await activeDb.insert(detectedObjects).values([
    {
      id: "det-m31",
      photoId: "photo-m31",
      catalogObjectId: "NGC0224",
      rawLabel: "M31",
      source: "astrometry",
    },
    {
      id: "det-ngc7000",
      photoId: "photo-ngc7000",
      catalogObjectId: "NGC7000",
      rawLabel: "NGC 7000",
      source: "astrometry",
    },
    {
      id: "det-draft",
      photoId: "photo-draft",
      catalogObjectId: "NGC1976",
      rawLabel: "M42",
      source: "astrometry",
    },
  ]);
}

describe("GET /api/photos", () => {
  beforeEach(async () => {
    await seedFixtures();
  });

  it("returns published photos, facets, and CDN URLs with public cache headers", async () => {
    const { GET } = await import("@/app/api/photos/route");
    const request = new NextRequest("http://localhost:3000/api/photos?tipo=galaxias");
    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(
      "public, s-maxage=60, stale-while-revalidate=300",
    );

    const body = (await response.json()) as {
      items: Array<{ slug: string; thumbVariant: { url: string } | null }>;
      nextCursor: string | null;
      facets: { categories: string[]; constellations: Array<{ code: string; name: string }> };
    };

    expect(body.items.map((item) => item.slug)).toEqual(["andromeda-m31"]);
    expect(body.items[0]?.thumbVariant?.url).toBe(
      "https://cdn-dev.polaris.andypr.dev/public/photos/photo-m31/thumb.webp",
    );
    expect(body.nextCursor).toBeNull();
    expect(body.facets.constellations.map((c) => c.code)).toEqual(["And", "Cyg"]);
  });

  it("paginates deterministically using cursor and limit", async () => {
    const { GET } = await import("@/app/api/photos/route");
    const page1Res = await GET(new NextRequest("http://localhost:3000/api/photos?limit=1"));
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ slug: string }>;
      nextCursor: string | null;
    };
    expect(page1.items.map((i) => i.slug)).toEqual(["andromeda-m31"]);
    expect(page1.nextCursor).not.toBeNull();

    const page2Res = await GET(
      new NextRequest(
        `http://localhost:3000/api/photos?limit=1&cursor=${encodeURIComponent(page1.nextCursor!)}`,
      ),
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as {
      items: Array<{ slug: string }>;
      nextCursor: string | null;
    };
    expect(page2.items.map((i) => i.slug)).toEqual(["nebulosa-norteamerica"]);
    expect(page2.nextCursor).toBeNull();
  });

  it("returns 400 VALIDATION_ERROR on invalid query parameters", async () => {
    const { GET } = await import("@/app/api/photos/route");

    const badCategory = await GET(
      new NextRequest("http://localhost:3000/api/photos?tipo=invalida"),
    );
    expect(badCategory.status).toBe(400);
    const body = (await badCategory.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");

    const badCursor = await GET(new NextRequest("http://localhost:3000/api/photos?cursor=broken"));
    expect(badCursor.status).toBe(400);
  });
});
