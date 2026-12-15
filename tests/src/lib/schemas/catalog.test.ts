import { describe, expect, it } from "vitest";
import { catalogSearchQuerySchema, parseCatalogSearchParams } from "@/lib/schemas/catalog";

describe("catalog search schemas", () => {
  it("applies default limit and trims empty strings safely", () => {
    const parsed = catalogSearchQuerySchema.parse({
      query: "  M31  ",
      objectType: "",
      constellation: "   ",
      limit: "",
    });

    expect(parsed).toEqual({
      query: "M31",
      objectType: undefined,
      constellation: undefined,
      limit: 15,
    });
  });

  it("rejects out-of-range limits and overly long query strings", () => {
    expect(catalogSearchQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(catalogSearchQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
    expect(catalogSearchQuerySchema.safeParse({ query: "a".repeat(121) }).success).toBe(false);
  });

  it("parses URLSearchParams with q or query aliases", () => {
    const parsed = parseCatalogSearchParams(
      new URLSearchParams("q=Orion&objectType=HII&constellation=Ori&limit=10"),
    );

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        query: "Orion",
        objectType: "HII",
        constellation: "Ori",
        limit: 10,
      });
    }
  });
});
