import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

/**
 * Creates a Drizzle ORM client bound to a Cloudflare D1 database instance.
 */
export function createDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type PolarisDb = ReturnType<typeof createDb>;

/**
 * Resolves the active Cloudflare D1 binding from the OpenNext request context.
 */
export async function getDb(): Promise<PolarisDb> {
  const { env } = await getCloudflareContext({ async: true });
  if (!env.DB) {
    throw new Error("Cloudflare D1 binding 'DB' is not configured in the current environment.");
  }
  return createDb(env.DB);
}

export { schema };
