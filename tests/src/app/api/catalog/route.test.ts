// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyDrizzleMigrations, createInMemoryD1 } from "@tests/helpers/d1-sqlite";
import { createDb, type PolarisDb } from "@/db";
import { buildOpenNgcSeedSql, parseOpenNgcCsv } from "@/db/openngc";

let activeDb: PolarisDb;

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/db")>();
  return {
    ...actual,
    getDb: vi.fn(async () => activeDb),
  };
});

async function seedCatalog() {
  const { sqlite, d1 } = createInMemoryD1();
  applyDrizzleMigrations(sqlite, path.resolve(process.cwd(), "drizzle"));
  const csv = fs.readFileSync(
    path.resolve(process.cwd(), "tests/fixtures/openngc-sample.csv"),
    "utf8",
  );
  sqlite.exec(buildOpenNgcSeedSql(parseOpenNgcCsv(csv), 5));
  activeDb = createDb(d1);
}

describe("GET /api/catalog", () => {
  beforeEach(async () => {
    await seedCatalog();
  });

  it("returns matching OpenNGC entries with Spanish labels and long cache headers", async () => {
    const { GET } = await import("@/app/api/catalog/route");
    const response = await GET(new NextRequest("http://localhost:3000/api/catalog?q=M31&limit=5"));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe(
      "public, s-maxage=3600, stale-while-revalidate=86400",
    );

    const body = (await response.json()) as {
      items: Array<{
        designation: string;
        messier: string | null;
        constellationName: string | null;
      }>;
    };
    expect(body.items[0]?.designation).toBe("NGC0224");
    expect(body.items[0]?.messier).toBe("M31");
    expect(body.items[0]?.constellationName).toBe("Andrómeda");
  });

  it("returns 400 VALIDATION_ERROR on invalid query params", async () => {
    const { GET } = await import("@/app/api/catalog/route");
    const response = await GET(new NextRequest("http://localhost:3000/api/catalog?limit=999"));

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });
});
