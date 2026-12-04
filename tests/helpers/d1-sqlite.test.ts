import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDb } from "@/db";
import { equipmentProfiles, photos } from "@/db/schema";
import { applyDrizzleMigrations, createInMemoryD1 } from "@tests/helpers/d1-sqlite";

function setupD1TestDb() {
  const { sqlite, d1 } = createInMemoryD1();
  applyDrizzleMigrations(sqlite, path.resolve(process.cwd(), "drizzle"));
  return { sqlite, d1, db: createDb(d1) };
}

describe("in-memory D1 SQLite test adapter", () => {
  it("preserves duplicate column names across multi-table Drizzle leftJoin queries", async () => {
    const { db } = setupD1TestDb();

    await db.insert(equipmentProfiles).values({
      id: "rig-1",
      name: "Askar FRA400 + ASI2600MC",
      telescope: "Askar FRA400",
      camera: "ZWO ASI2600MC Pro",
      focalLengthMm: 400,
      createdAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-11-02T10:00:00.000Z",
    });

    await db.insert(photos).values([
      {
        id: "photo-1",
        slug: "galaxia-andromeda-m31",
        title: "Galaxia de Andrómeda (M31)",
        status: "published",
        equipmentProfileId: "rig-1",
        createdAt: "2026-11-10T20:00:00.000Z",
        updatedAt: "2026-11-11T20:00:00.000Z",
      },
      {
        id: "photo-2",
        slug: "nebulosa-orion-m42",
        title: "Nebulosa de Orión (M42)",
        status: "draft",
        equipmentProfileId: null,
        createdAt: "2026-11-12T20:00:00.000Z",
        updatedAt: "2026-11-13T20:00:00.000Z",
      },
    ]);

    const rows = await db
      .select()
      .from(photos)
      .leftJoin(equipmentProfiles, eq(photos.equipmentProfileId, equipmentProfiles.id))
      .orderBy(asc(photos.id));

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      photos: {
        id: "photo-1",
        slug: "galaxia-andromeda-m31",
        title: "Galaxia de Andrómeda (M31)",
        equipmentProfileId: "rig-1",
        createdAt: "2026-11-10T20:00:00.000Z",
        updatedAt: "2026-11-11T20:00:00.000Z",
      },
      equipment_profiles: {
        id: "rig-1",
        name: "Askar FRA400 + ASI2600MC",
        telescope: "Askar FRA400",
        camera: "ZWO ASI2600MC Pro",
        focalLengthMm: 400,
        createdAt: "2026-11-01T10:00:00.000Z",
        updatedAt: "2026-11-02T10:00:00.000Z",
      },
    });
    expect(rows[1]?.photos.id).toBe("photo-2");
    expect(rows[1]?.photos.equipmentProfileId).toBeNull();
    expect(rows[1]?.equipment_profiles).toBeNull();
  });

  it("raw({ columnNames: true }) preserves duplicate column names and returns headers on 0 rows", async () => {
    const { d1, db } = setupD1TestDb();

    await db.insert(equipmentProfiles).values({
      id: "rig-1",
      name: "Askar FRA400",
      createdAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-11-01T10:00:00.000Z",
    });

    await db.insert(photos).values({
      id: "photo-1",
      slug: "galaxia-andromeda-m31",
      title: "M31",
      status: "published",
      equipmentProfileId: "rig-1",
      createdAt: "2026-11-10T20:00:00.000Z",
      updatedAt: "2026-11-10T20:00:00.000Z",
    });

    const sql =
      "SELECT p.id, e.id, p.created_at, e.created_at FROM photos p JOIN equipment_profiles e ON p.equipment_profile_id = e.id WHERE p.id = ?";

    const matchedWithHeaders = await d1.prepare(sql).bind("photo-1").raw({ columnNames: true });
    expect(matchedWithHeaders).toEqual([
      ["id", "id", "created_at", "created_at"],
      ["photo-1", "rig-1", "2026-11-10T20:00:00.000Z", "2026-11-01T10:00:00.000Z"],
    ]);

    const emptyWithHeaders = await d1.prepare(sql).bind("missing-photo").raw({ columnNames: true });
    expect(emptyWithHeaders).toEqual([["id", "id", "created_at", "created_at"]]);

    const matchedWithoutHeaders = await d1.prepare(sql).bind("photo-1").raw();
    expect(matchedWithoutHeaders).toEqual([
      ["photo-1", "rig-1", "2026-11-10T20:00:00.000Z", "2026-11-01T10:00:00.000Z"],
    ]);

    const emptyWithoutHeaders = await d1.prepare(sql).bind("missing-photo").raw();
    expect(emptyWithoutHeaders).toEqual([]);
  });

  it("d1.batch() commits atomically on success and rolls back if a later statement fails", async () => {
    const { sqlite, d1, db } = setupD1TestDb();

    await expect(
      d1.batch([
        d1
          .prepare("INSERT INTO equipment_profiles (id, name) VALUES (?, ?)")
          .bind("rig-rollback", "Takahashi FSQ-85"),
        d1
          .prepare("INSERT INTO photos (id, slug, title, equipment_profile_id) VALUES (?, ?, ?, ?)")
          .bind("photo-bad-fk", "bad-fk-photo", "Bad FK", "non-existent-rig"),
      ]),
    ).rejects.toThrow();

    expect(sqlite.isTransaction).toBe(false);
    expect(await db.select().from(equipmentProfiles)).toHaveLength(0);
    expect(await db.select().from(photos)).toHaveLength(0);

    const results = await d1.batch([
      d1
        .prepare("INSERT INTO equipment_profiles (id, name) VALUES (?, ?)")
        .bind("rig-ok", "Takahashi FSQ-85"),
      d1
        .prepare("INSERT INTO photos (id, slug, title, equipment_profile_id) VALUES (?, ?, ?, ?)")
        .bind("photo-ok", "ok-photo", "Valid Photo", "rig-ok"),
    ]);

    expect(results).toHaveLength(2);
    expect(sqlite.isTransaction).toBe(false);
    expect(await db.select().from(equipmentProfiles)).toHaveLength(1);
    expect(await db.select().from(photos)).toHaveLength(1);
  });
});
