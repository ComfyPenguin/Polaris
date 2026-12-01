import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { buildOpenNgcSeedSql, parseOpenNgcCsv, type OpenNgcRecord } from "../src/db/openngc";

const OPENNGC_COMMIT_SHA = "be3cd6c5498806a2fbb2f7e0452ef802dbb02be0";
const DEFAULT_OPENNGC_URLS = [
  `https://raw.githubusercontent.com/mattiaverga/OpenNGC/${OPENNGC_COMMIT_SHA}/database_files/NGC.csv`,
  `https://raw.githubusercontent.com/mattiaverga/OpenNGC/${OPENNGC_COMMIT_SHA}/database_files/addendum.csv`,
] as const;

type TargetMode = "local" | "remote-dev" | "remote-production" | "sql-only";

interface CliOptions {
  mode: TargetMode;
  allowProduction: boolean;
  inputs: string[];
  outPath?: string;
  batchSize: number;
}

function parseCliArgs(argv: string[]): CliOptions {
  let mode: TargetMode = "local";
  let allowProduction = false;
  const inputs: string[] = [];
  let explicitOutPath: string | undefined;
  let batchSize = 50;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--local") {
      mode = "local";
    } else if (arg === "--remote-dev") {
      mode = "remote-dev";
    } else if (arg === "--remote-production") {
      mode = "remote-production";
    } else if (arg === "--allow-production") {
      allowProduction = true;
    } else if (arg === "--sql-only") {
      mode = "sql-only";
    } else if (arg === "--input") {
      const value = argv[++i];
      if (!value) throw new Error("--input requires a file path");
      inputs.push(value);
    } else if (arg === "--out") {
      const value = argv[++i];
      if (!value) throw new Error("--out requires a file path");
      explicitOutPath = path.resolve(process.cwd(), value);
    } else if (arg === "--batch-size") {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value <= 0) {
        throw new Error("--batch-size must be a positive integer");
      }
      batchSize = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const outPath =
    explicitOutPath ??
    (mode === "sql-only"
      ? path.resolve(process.cwd(), ".wrangler/openngc-seed-sql-only.sql")
      : undefined);

  return { mode, allowProduction, inputs, outPath, batchSize };
}

async function loadCsvSources(inputs: string[]): Promise<string[]> {
  if (inputs.length > 0) {
    return inputs.map((filePath) => fs.readFileSync(path.resolve(process.cwd(), filePath), "utf8"));
  }

  const contents: string[] = [];
  for (const url of DEFAULT_OPENNGC_URLS) {
    console.log(`Downloading ${url}...`);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to download ${url}: HTTP ${response.status}`);
    }
    contents.push(await response.text());
  }
  return contents;
}

function deduplicateRecords(records: OpenNgcRecord[]): OpenNgcRecord[] {
  const byDesignation = new Map<string, OpenNgcRecord>();
  for (const record of records) {
    byDesignation.set(record.designation, record);
  }
  return Array.from(byDesignation.values());
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));

  if (options.mode === "remote-production" && !options.allowProduction) {
    throw new Error(
      "Refusing to seed production D1 without explicit --allow-production confirmation.",
    );
  }

  const csvPayloads = await loadCsvSources(options.inputs);
  const parsed = csvPayloads.flatMap((csv) => parseOpenNgcCsv(csv));
  const records = deduplicateRecords(parsed);

  if (records.length === 0) {
    throw new Error("No OpenNGC records were parsed; aborting seed.");
  }

  const sqlOutput = buildOpenNgcSeedSql(records, options.batchSize);

  let tempDir: string | undefined;
  let sqlPath: string;
  if (options.outPath) {
    sqlPath = options.outPath;
    fs.mkdirSync(path.dirname(sqlPath), { recursive: true });
  } else {
    const wranglerDir = path.resolve(process.cwd(), ".wrangler");
    fs.mkdirSync(wranglerDir, { recursive: true });
    tempDir = fs.mkdtempSync(path.join(wranglerDir, `openngc-seed-${options.mode}-`));
    sqlPath = path.join(tempDir, "seed.sql");
  }

  try {
    fs.writeFileSync(sqlPath, sqlOutput, "utf8");
    console.log(`Generated ${records.length} deduplicated OpenNGC records -> ${sqlPath}`);

    if (options.mode === "sql-only") {
      return;
    }

    const wranglerArgs = ["d1", "execute", "DB", "--file", sqlPath];
    if (options.mode === "local") {
      wranglerArgs.push("--local");
    } else if (options.mode === "remote-dev") {
      wranglerArgs.push("--remote", "--env", "dev", "-y");
    } else if (options.mode === "remote-production") {
      wranglerArgs.push("--remote", "--env", "production", "-y");
    }

    console.log(`Executing: wrangler ${wranglerArgs.join(" ")}`);
    execFileSync("wrangler", wranglerArgs, {
      stdio: "inherit",
      env: { ...process.env, CI: "true" },
    });
  } finally {
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
