// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyDrizzleMigrations, createInMemoryD1 } from "@tests/helpers/d1-sqlite";
import { createDb, type PolarisDb } from "@/db";
import { buildOpenNgcSeedSql, parseOpenNgcCsv } from "@/db/openngc";
import { detectedObjects, equipmentProfiles, photos, photoVariants } from "@/db/schema";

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

  await activeDb.insert(equipmentProfiles).values({
    id: "rig-1",
    name: "FRA400",
    telescope: "Askar FRA400",
    camera: "ASI2600MC",
    focalLengthMm: 400,
    apertureMm: 72,
  });

  await activeDb.insert(photos).values([
    {
      id: "photo-m31",
      slug: "andromeda-m31",
      title: "Galaxia de Andrómeda",
      status: "published",
      publishedAt: "2026-12-03T20:00:00Z",
      equipmentProfileId: "rig-1",
      raDeg: 10.6847,
      decDeg: 41.2689,
    },
    {
      id: "photo-draft",
      slug: "andromeda-borrador",
      title: "Borrador",
      status: "draft",
    },
  ]);

  await activeDb.insert(photoVariants).values([
    {
      id: "v-web",
      photoId: "photo-m31",
      kind: "web",
      r2Key: "public/photos/photo-m31/web.webp",
      mimeType: "image/webp",
      width: 2400,
      height: 1600,
      sizeBytes: 340000,
    },
    {
      id: "v-solve",
      photoId: "photo-m31",
      kind: "solve",
      r2Key: "private/staging/photo-m31/solve.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 120000,
    },
  ]);

  await activeDb.insert(detectedObjects).values({
    id: "det-m31",
    photoId: "photo-m31",
    catalogObjectId: "NGC0224",
    rawLabel: "M31",
    source: "astrometry",
  });
}

describe("GET /api/photos/[slug]", () => {
  beforeEach(async () => {
    await seedFixtures();
  });

  it("returns published photo detail with public variants, equipment, and detected objects", async () => {
    const { GET } = await import("@/app/api/photos/[slug]/route");
    const response = await GET(new NextRequest("http://localhost:3000/api/photos/andromeda-m31"), {
      params: Promise.resolve({ slug: "andromeda-m31" }),
    } as never);

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(
      "public, s-maxage=60, stale-while-revalidate=300",
    );

    const body = (await response.json()) as {
      photo: {
        slug: string;
        variants: Array<{ kind: string; url: string }>;
        equipment: { name: string } | null;
      };
    };

    expect(body.photo.slug).toBe("andromeda-m31");
    expect(body.photo.variants.map((v) => v.kind)).toEqual(["web"]);
    expect(body.photo.equipment?.name).toBe("FRA400");
  });

  it("returns 404 for nonexistent or unpublished captures", async () => {
    const { GET } = await import("@/app/api/photos/[slug]/route");

    const draftRes = await GET(
      new NextRequest("http://localhost:3000/api/photos/andromeda-borrador"),
      { params: Promise.resolve({ slug: "andromeda-borrador" }) } as never,
    );
    expect(draftRes.status).toBe(404);

    const missingRes = await GET(new NextRequest("http://localhost:3000/api/photos/inexistente"), {
      params: Promise.resolve({ slug: "inexistente" }),
    } as never);
    expect(missingRes.status).toBe(404);
  });

  it("returns 400 for invalid slug syntax", async () => {
    const { GET } = await import("@/app/api/photos/[slug]/route");
    const response = await GET(new NextRequest("http://localhost:3000/api/photos/Bad_Slug"), {
      params: Promise.resolve({ slug: "Bad_Slug" }),
    } as never);

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });
});
