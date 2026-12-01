export interface OpenNgcRecord {
  id: string;
  designation: string;
  messier: string | null;
  ngc: string | null;
  ic: string | null;
  commonName: string | null;
  aliases: string | null;
  objectType: string;
  constellation: string | null;
  raDeg: number | null;
  decDeg: number | null;
  magnitude: number | null;
  majorAxisArcmin: number | null;
  minorAxisArcmin: number | null;
  positionAngleDeg: number | null;
  hubbleType: string | null;
  searchText: string;
  source: "openngc";
}

const REQUIRED_COLUMNS = [
  "Name",
  "Type",
  "RA",
  "Dec",
  "Const",
  "MajAx",
  "MinAx",
  "PosAng",
  "B-Mag",
  "V-Mag",
  "Hubble",
  "M",
  "NGC",
  "IC",
  "Identifiers",
  "Common names",
] as const;

/**
 * Parses a sexagesimal Right Ascension string (`HH:MM:SS.ss`) into decimal degrees `[0, 360)`.
 */
export function parseRightAscensionDeg(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = /^(\d{1,2}):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(trimmed);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds) ||
    hours < 0 ||
    hours >= 24 ||
    minutes < 0 ||
    minutes >= 60 ||
    seconds < 0 ||
    seconds >= 60
  ) {
    return null;
  }

  return (hours + minutes / 60 + seconds / 3600) * 15;
}

/**
 * Parses a sexagesimal Declination string (`[+-]DD:MM:SS.s`) into decimal degrees `[-90, 90]`.
 * Checks the leading sign character explicitly so values like `-00:24:54.8` stay negative.
 */
export function parseDeclinationDeg(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = /^([+-]?)(\d{1,2}):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(trimmed);
  if (!match) return null;

  const sign = match[1] === "-" ? -1 : 1;
  const degrees = Number(match[2]);
  const minutes = Number(match[3]);
  const seconds = Number(match[4]);

  if (
    !Number.isFinite(degrees) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds) ||
    degrees < 0 ||
    degrees > 90 ||
    minutes < 0 ||
    minutes >= 60 ||
    seconds < 0 ||
    seconds >= 60
  ) {
    return null;
  }

  const magnitude = degrees + minutes / 60 + seconds / 3600;
  if (magnitude > 90) return null;

  const value = sign * magnitude;
  return Object.is(value, -0) ? 0 : value;
}

/**
 * Normalizes astronomical catalog identifiers (e.g. `"M 031"` -> `"M31"`, `"NGC 0224"` -> `"NGC224"`).
 */
export function normalizeCatalogDesignation(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, "");
  const match = /^(M|NGC|IC|B|C|SH2-?)0*(\d+[A-Z]?)$/.exec(cleaned);
  if (match && match[1] && match[2]) {
    return `${match[1]}${match[2]}`;
  }
  return cleaned;
}

function parseOptionalFloat(raw: string | undefined): number | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function splitSemicolonCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (ch === ";" && !inQuotes) {
      fields.push(current);
      current = "";
      continue;
    }

    current += ch;
  }

  fields.push(current);
  return fields;
}

function formatPrefixedNumber(prefix: "M" | "NGC" | "IC", raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  const normalized = trimmed.toUpperCase().replace(/\s+/g, "");
  if (normalized.startsWith(prefix)) {
    return normalizeCatalogDesignation(normalized);
  }
  const stripped = normalized.replace(/^0+/, "") || "0";
  return `${prefix}${stripped}`;
}

function buildSearchText(parts: Array<string | null | undefined>): string {
  const tokens = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    const trimmed = part.trim().toLowerCase();
    if (!trimmed) continue;
    tokens.add(trimmed);
    const compact = trimmed.replace(/\s+/g, "");
    if (compact) tokens.add(compact);
    const spaced = trimmed.replace(/^(ngc|ic|m|b|c)0*(\d+)/, "$1 $2");
    if (spaced !== trimmed) tokens.add(spaced);
  }
  return Array.from(tokens).join(" ");
}

/**
 * Parses semicolon-delimited OpenNGC CSV data (`NGC.csv` or `addendum.csv`) into normalized records.
 */
export function parseOpenNgcCsv(csvText: string): OpenNgcRecord[] {
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);

  if (lines.length === 0) return [];

  const headerFields = splitSemicolonCsvLine(lines[0]!).map((field) => field.trim());
  const colIndex = new Map<string, number>();
  headerFields.forEach((name, idx) => {
    colIndex.set(name, idx);
  });

  for (const required of REQUIRED_COLUMNS) {
    if (!colIndex.has(required)) {
      throw new Error(`OpenNGC CSV is missing required column '${required}'`);
    }
  }

  const getField = (row: string[], col: string): string => {
    const idx = colIndex.get(col);
    return idx === undefined ? "" : (row[idx] ?? "").trim();
  };

  const records: OpenNgcRecord[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const fields = splitSemicolonCsvLine(lines[i]!);
    const designation = getField(fields, "Name");
    const objectType = getField(fields, "Type");

    if (!designation || !objectType) continue;

    const normalizedFromName = normalizeCatalogDesignation(designation);
    const ownMessier = /^M\d/.test(normalizedFromName) ? normalizedFromName : null;
    const ownNgc = /^NGC\d/.test(normalizedFromName) ? normalizedFromName : null;
    const ownIc = /^IC\d/.test(normalizedFromName) ? normalizedFromName : null;

    const messierFromCol = formatPrefixedNumber("M", getField(fields, "M"));
    const ngcFromCol = formatPrefixedNumber("NGC", getField(fields, "NGC"));
    const icFromCol = formatPrefixedNumber("IC", getField(fields, "IC"));

    const messier = ownMessier ?? messierFromCol;
    const ngc = ownNgc ?? ngcFromCol;
    const ic = ownIc ?? icFromCol;

    const commonNamesList = getField(fields, "Common names")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const commonName = commonNamesList[0] ?? null;

    const crossRefs = [
      messierFromCol && messierFromCol !== messier ? messierFromCol : null,
      ngcFromCol && ngcFromCol !== ngc ? ngcFromCol : null,
      icFromCol && icFromCol !== ic ? icFromCol : null,
    ].filter((value): value is string => value !== null);

    const extraNames = commonNamesList.slice(1);
    const identifierList = getField(fields, "Identifiers")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const combinedAliases = Array.from(new Set([...extraNames, ...crossRefs, ...identifierList]));
    const aliases = combinedAliases.length > 0 ? combinedAliases.join(", ") : null;

    const vMag = parseOptionalFloat(getField(fields, "V-Mag"));
    const bMag = parseOptionalFloat(getField(fields, "B-Mag"));
    const magnitude = vMag ?? bMag;

    const constellation = getField(fields, "Const") || null;
    const hubbleType = getField(fields, "Hubble") || null;

    const searchText = buildSearchText([
      designation,
      normalizedFromName,
      messier,
      ngc,
      ic,
      messierFromCol,
      ngcFromCol,
      icFromCol,
      commonName,
      aliases,
      constellation,
      objectType,
    ]);

    records.push({
      id: designation,
      designation,
      messier,
      ngc,
      ic,
      commonName,
      aliases,
      objectType,
      constellation,
      raDeg: parseRightAscensionDeg(getField(fields, "RA")),
      decDeg: parseDeclinationDeg(getField(fields, "Dec")),
      magnitude,
      majorAxisArcmin: parseOptionalFloat(getField(fields, "MajAx")),
      minorAxisArcmin: parseOptionalFloat(getField(fields, "MinAx")),
      positionAngleDeg: parseOptionalFloat(getField(fields, "PosAng")),
      hubbleType,
      searchText,
      source: "openngc",
    });
  }

  return records;
}

function sqlLiteral(value: string | number | null): string {
  if (value === null) return "NULL";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "NULL";
  }
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Generates idempotent batched SQL `UPSERT` statements compatible with `wrangler d1 execute`.
 * Intentionally omits `BEGIN TRANSACTION`/`COMMIT` because remote D1 rejects explicit transaction blocks.
 */
export function buildOpenNgcSeedSql(records: readonly OpenNgcRecord[], batchSize = 50): string {
  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new Error("batchSize must be a positive integer");
  }
  if (records.length === 0) return "";

  const statements: string[] = [];

  for (let start = 0; start < records.length; start += batchSize) {
    const chunk = records.slice(start, start + batchSize);
    const valueRows = chunk.map(
      (record) =>
        `(${[
          sqlLiteral(record.id),
          sqlLiteral(record.designation),
          sqlLiteral(record.messier),
          sqlLiteral(record.ngc),
          sqlLiteral(record.ic),
          sqlLiteral(record.commonName),
          sqlLiteral(record.aliases),
          sqlLiteral(record.objectType),
          sqlLiteral(record.constellation),
          sqlLiteral(record.raDeg),
          sqlLiteral(record.decDeg),
          sqlLiteral(record.magnitude),
          sqlLiteral(record.majorAxisArcmin),
          sqlLiteral(record.minorAxisArcmin),
          sqlLiteral(record.positionAngleDeg),
          sqlLiteral(record.hubbleType),
          sqlLiteral(record.searchText),
          sqlLiteral(record.source),
        ].join(", ")})`,
    );

    statements.push(
      [
        "INSERT INTO catalog_objects (id, designation, messier, ngc, ic, common_name, aliases, object_type, constellation, ra_deg, dec_deg, magnitude, major_axis_arcmin, minor_axis_arcmin, position_angle_deg, hubble_type, search_text, source)",
        `VALUES\n${valueRows.join(",\n")}`,
        "ON CONFLICT(designation) DO UPDATE SET",
        "  messier = excluded.messier,",
        "  ngc = excluded.ngc,",
        "  ic = excluded.ic,",
        "  common_name = excluded.common_name,",
        "  aliases = excluded.aliases,",
        "  object_type = excluded.object_type,",
        "  constellation = excluded.constellation,",
        "  ra_deg = excluded.ra_deg,",
        "  dec_deg = excluded.dec_deg,",
        "  magnitude = excluded.magnitude,",
        "  major_axis_arcmin = excluded.major_axis_arcmin,",
        "  minor_axis_arcmin = excluded.minor_axis_arcmin,",
        "  position_angle_deg = excluded.position_angle_deg,",
        "  hubble_type = excluded.hubble_type,",
        "  search_text = excluded.search_text,",
        "  source = excluded.source,",
        "  updated_at = (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));",
      ].join("\n"),
    );
  }

  return `${statements.join("\n\n")}\n`;
}
