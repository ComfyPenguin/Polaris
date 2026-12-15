// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyDrizzleMigrations, createInMemoryD1 } from "@tests/helpers/d1-sqlite";
import { createDb } from "@/db";
import { buildOpenNgcSeedSql, parseOpenNgcCsv } from "@/db/openngc";
import { fetchCatalogSearch } from "@/server/data/catalog";

function setupSeededDb() {
  const { sqlite, d1 } = createInMemoryD1();
  applyDrizzleMigrations(sqlite, path.resolve(process.cwd(), "drizzle"));
  const fixturePath = path.resolve(process.cwd(), "tests/fixtures/openngc-sample.csv");
  const csv = fs.readFileSync(fixturePath, "utf8");
  sqlite.exec(buildOpenNgcSeedSql(parseOpenNgcCsv(csv), 5));
  return createDb(d1);
}

describe("public catalog DAL", () => {
  it("maps OpenNGC rows into minimal Spanish DTOs", async () => {
    const db = setupSeededDb();

    const items = await fetchCatalogSearch(db, {
      query: "Orion",
      constellation: "Ori",
      limit: 10,
    });

    expect(items.length).toBeGreaterThan(0);
    const m42 = items.find((item) => item.designation === "NGC1976");
    expect(m42).toMatchObject({
      designation: "NGC1976",
      messier: "M42",
      commonName: "Great Orion Nebula",
      objectType: "Cl+N",
      objectTypeLabel: "Cúmulo y nebulosa",
      category: "nebulosas",
      constellation: "Ori",
      constellationName: "Orión",
    });
  });
});
