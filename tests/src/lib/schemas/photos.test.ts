import { describe, expect, it } from "vitest";
import {
  PHOTO_CATEGORIES,
  decodePublishedPhotoCursor,
  encodePublishedPhotoCursor,
  parsePublishedPhotosSearchParams,
  photoCategorySchema,
  publishedPhotosQuerySchema,
  slugSchema,
} from "@/lib/schemas/photos";

describe("photos schemas and query parsing", () => {
  it("defines expected public photo categories", () => {
    expect(PHOTO_CATEGORIES).toEqual([
      "cielo-profundo",
      "galaxias",
      "nebulosas",
      "cumulos",
      "planetaria",
    ]);

    for (const category of PHOTO_CATEGORIES) {
      expect(photoCategorySchema.safeParse(category).success).toBe(true);
    }
    expect(photoCategorySchema.safeParse("cometas").success).toBe(false);
  });

  it("validates URL slugs strictly", () => {
    expect(slugSchema.safeParse("galaxia-andromeda-m31").success).toBe(true);
    expect(slugSchema.safeParse("M31").success).toBe(false);
    expect(slugSchema.safeParse("-leading").success).toBe(false);
    expect(slugSchema.safeParse("").success).toBe(false);
  });

  it("encodes and decodes opaque pagination cursors safely", () => {
    const encoded = encodePublishedPhotoCursor({
      sortTs: 1763676000,
      id: "photo-m31",
    });

    expect(typeof encoded).toBe("string");
    expect(encoded.length).toBeGreaterThan(0);
    expect(decodePublishedPhotoCursor(encoded)).toEqual({
      sortTs: 1763676000,
      id: "photo-m31",
    });

    expect(decodePublishedPhotoCursor("not-valid-base64!!!")).toBeNull();
    expect(
      decodePublishedPhotoCursor(
        Buffer.from(JSON.stringify({ sortTs: "bad", id: "" })).toString("base64url"),
      ),
    ).toBeNull();
  });

  it("validates query params and avoids coercing empty limit strings to 0", () => {
    const withDefaults = publishedPhotosQuerySchema.parse({});
    expect(withDefaults.limit).toBe(24);
    expect(withDefaults.category).toBeUndefined();

    const withEmptyLimit = publishedPhotosQuerySchema.parse({
      limit: "",
      category: "",
      constellation: "   ",
      query: "",
      cursor: "",
    });
    expect(withEmptyLimit.limit).toBe(24);
    expect(withEmptyLimit.category).toBeUndefined();
    expect(withEmptyLimit.constellation).toBeUndefined();
    expect(withEmptyLimit.query).toBeUndefined();
    expect(withEmptyLimit.cursor).toBeUndefined();

    expect(publishedPhotosQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(publishedPhotosQuerySchema.safeParse({ limit: 61 }).success).toBe(false);
    expect(publishedPhotosQuerySchema.safeParse({ category: "invalid" }).success).toBe(false);
    expect(publishedPhotosQuerySchema.safeParse({ cursor: "corrupt-cursor" }).success).toBe(false);
  });

  it("normalizes URLSearchParams and Next.js searchParams objects including tipo and q aliases", () => {
    const fromUrl = parsePublishedPhotosSearchParams(
      new URLSearchParams("tipo=galaxias&constellation=And&q=M31&limit=12"),
    );
    expect(fromUrl.success).toBe(true);
    if (fromUrl.success) {
      expect(fromUrl.data).toEqual({
        category: "galaxias",
        constellation: "And",
        query: "M31",
        cursor: undefined,
        limit: 12,
      });
    }

    const fromRecord = parsePublishedPhotosSearchParams({
      category: ["nebulosas", "galaxias"],
      query: "  Orión ",
      limit: "",
    });
    expect(fromRecord.success).toBe(true);
    if (fromRecord.success) {
      expect(fromRecord.data.category).toBe("nebulosas");
      expect(fromRecord.data.query).toBe("Orión");
      expect(fromRecord.data.limit).toBe(24);
    }

    const invalid = parsePublishedPhotosSearchParams(new URLSearchParams("tipo=desconocida"));
    expect(invalid.success).toBe(false);
  });
});
