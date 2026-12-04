import { describe, expect, it } from "vitest";
import {
  buildOpenNgcSeedSql,
  normalizeCatalogDesignation,
  parseDeclinationDeg,
  parseOpenNgcCsv,
  parseRightAscensionDeg,
} from "@/db/openngc";

describe("astronomical coordinate parsers", () => {
  it("parses Right Ascension HH:MM:SS.ss into decimal degrees", () => {
    expect(parseRightAscensionDeg("00:00:00")).toBe(0);
    expect(parseRightAscensionDeg("12:00:00")).toBe(180);
    expect(parseRightAscensionDeg("00:42:44.35")).toBeCloseTo(10.6847916, 5);
  });

  it("rejects out-of-range or malformed Right Ascension strings", () => {
    expect(parseRightAscensionDeg("")).toBeNull();
    expect(parseRightAscensionDeg("24:00:00")).toBeNull();
    expect(parseRightAscensionDeg("10:60:00")).toBeNull();
    expect(parseRightAscensionDeg("10:15:60")).toBeNull();
    expect(parseRightAscensionDeg("invalid")).toBeNull();
  });

  it("parses Declination preserving negative sign on -00:MM:SS.s", () => {
    expect(parseDeclinationDeg("+41:16:08.6")).toBeCloseTo(41.2690555, 5);
    expect(parseDeclinationDeg("-00:24:54.8")).toBeLessThan(0);
    expect(parseDeclinationDeg("-00:24:54.8")).toBeCloseTo(-0.4152222, 5);
    expect(parseDeclinationDeg("+00:00:00")).toBe(0);
    expect(parseDeclinationDeg("-90:00:00")).toBe(-90);
    expect(parseDeclinationDeg("+90:00:00")).toBe(90);
  });

  it("rejects invalid Declination strings", () => {
    expect(parseDeclinationDeg("")).toBeNull();
    expect(parseDeclinationDeg("+90:01:00")).toBeNull();
    expect(parseDeclinationDeg("-91:00:00")).toBeNull();
    expect(parseDeclinationDeg("+12:60:00")).toBeNull();
    expect(parseDeclinationDeg("bad")).toBeNull();
  });
});

describe("normalizeCatalogDesignation", () => {
  it("strips spacing and leading zeros from Messier, NGC, IC, Barnard, and Caldwell IDs", () => {
    expect(normalizeCatalogDesignation("m 031")).toBe("M31");
    expect(normalizeCatalogDesignation("NGC 0224")).toBe("NGC224");
    expect(normalizeCatalogDesignation("ic0434")).toBe("IC434");
    expect(normalizeCatalogDesignation("B 033")).toBe("B33");
    expect(normalizeCatalogDesignation("C014")).toBe("C14");
    expect(normalizeCatalogDesignation("NGC 0224A")).toBe("NGC224A");
  });
});

describe("OpenNGC CSV parsing and SQL generation", () => {
  it("parses semicolon-delimited CSV rows including apostrophes and missing values", () => {
    const sample = [
      "Name;Type;RA;Dec;Const;MajAx;MinAx;PosAng;B-Mag;V-Mag;Hubble;M;NGC;IC;Identifiers;Common names",
      "NGC0224;G;00:42:44.35;+41:16:08.6;And;177.83;69.66;35;4.29;3.44;Sb;031;;;UGC 00454;Andromeda Galaxy",
      "NGC6822;G;19:44:56.18;-14:47:51.2;Sgr;15.49;13.49;120;9.30;8.75;;;;;PGC 063616;Barnard's Galaxy",
      "IC0001;**;00:08:27.05;+27:43:03.6;Peg;;;;;;;;;;;",
    ].join("\n");

    const records = parseOpenNgcCsv(sample);
    expect(records).toHaveLength(3);

    expect(records[0]).toMatchObject({
      designation: "NGC0224",
      messier: "M31",
      ngc: "NGC224",
      commonName: "Andromeda Galaxy",
      constellation: "And",
      magnitude: 3.44,
    });
    expect(records[1]?.commonName).toBe("Barnard's Galaxy");
    expect(records[2]?.magnitude).toBeNull();
    expect(records[2]?.commonName).toBeNull();
  });

  it("prioritizes primary designation over cross-reference columns while keeping cross-refs searchable", () => {
    const sample = [
      "Name;Type;RA;Dec;Const;MajAx;MinAx;PosAng;B-Mag;V-Mag;Hubble;M;NGC;IC;Identifiers;Common names",
      "NGC0123;G;00:27:00.00;-01:36:00.0;Cet;;;;;;;;0456;;;Companion",
    ].join("\n");

    const [record] = parseOpenNgcCsv(sample);
    expect(record?.ngc).toBe("NGC123");
    expect(record?.aliases).toContain("NGC456");
    expect(record?.searchText).toContain("ngc456");
  });

  it("builds idempotent batched upsert SQL without transaction wrappers and escapes single quotes", () => {
    const sample = [
      "Name;Type;RA;Dec;Const;MajAx;MinAx;PosAng;B-Mag;V-Mag;Hubble;M;NGC;IC;Identifiers;Common names",
      "NGC6822;G;19:44:56.18;-14:47:51.2;Sgr;15.49;13.49;120;9.30;8.75;;;;;PGC 063616;Barnard's Galaxy",
      "NGC7000;HII;20:59:17.14;+44:31:43.6;Cyg;120.00;30.00;;4.00;;;;;;;North America Nebula",
    ].join("\n");

    const sql = buildOpenNgcSeedSql(parseOpenNgcCsv(sample), 1);

    expect(sql).not.toMatch(/\bBEGIN\s+TRANSACTION\b/i);
    expect(sql).not.toMatch(/\bCOMMIT\b/i);
    expect(sql).toContain("Barnard''s Galaxy");
    expect(sql).toContain("ON CONFLICT(designation) DO UPDATE SET");
    expect(sql.match(/INSERT INTO catalog_objects/g)).toHaveLength(2);
  });
});
