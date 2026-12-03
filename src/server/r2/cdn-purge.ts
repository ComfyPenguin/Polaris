import "server-only";
import { z } from "zod";
import { buildCdnPurgePrefix, normalizeCdnBaseUrl } from "@/lib/cdn";
import { photoIdSchema, publicPhotoKeySchema } from "@/lib/schemas/uploads";
import type { CdnPurgeConfig } from "@/server/env";
import { externalServiceError, fromZodError, validationError } from "@/server/errors";

const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4";
const DEFAULT_PURGE_TIMEOUT_MS = 10_000;
const MAX_FILES_PER_PURGE_BATCH = 30;

export interface CdnPurgeOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface PurgePhotoCdnCacheResult {
  purged: true;
  prefixes: string[];
  cloudflareResultId?: string;
}

export interface PurgeCdnUrlsResult {
  purged: boolean;
  files: string[];
  batches: number;
  cloudflareResultIds: string[];
}

const cloudflarePurgeResponseSchema = z.object({
  success: z.boolean(),
  result: z
    .object({
      id: z.string().optional(),
    })
    .nullable()
    .optional(),
  errors: z
    .array(
      z.object({
        code: z.number().optional(),
        message: z.string().optional(),
      }),
    )
    .optional(),
});

async function executeCloudflarePurge(
  payload: { prefixes: string[] } | { files: string[] },
  config: CdnPurgeConfig,
  options?: CdnPurgeOptions,
): Promise<string | undefined> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_PURGE_TIMEOUT_MS;
  const endpoint = `${CLOUDFLARE_API_BASE}/zones/${encodeURIComponent(config.zoneId)}/purge_cache`;

  let response: Response;
  try {
    response = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw externalServiceError("Cloudflare Cache Purge request failed due to a network error", {
      details: { zoneId: config.zoneId },
      cause: error instanceof Error ? error.name : "NetworkError",
    });
  }

  if (!response.ok) {
    throw externalServiceError(`Cloudflare Cache Purge API returned HTTP ${response.status}`, {
      details: { zoneId: config.zoneId, status: response.status },
    });
  }

  let rawBody: unknown;
  try {
    rawBody = await response.json();
  } catch {
    throw externalServiceError("Cloudflare Cache Purge API returned malformed JSON", {
      details: { zoneId: config.zoneId },
    });
  }

  const parsed = cloudflarePurgeResponseSchema.safeParse(rawBody);
  if (!parsed.success || !parsed.data.success) {
    throw externalServiceError("Cloudflare Cache Purge API rejected the purge request", {
      details: {
        zoneId: config.zoneId,
        errorCount: parsed.success ? (parsed.data.errors?.length ?? 0) : undefined,
      },
    });
  }

  return parsed.data.result?.id;
}

/**
 * Purges all cached CDN objects for a photo by its `host/public/photos/<photoId>` prefix.
 */
export async function purgePhotoCdnCache(
  photoId: string,
  config: CdnPurgeConfig,
  options?: CdnPurgeOptions,
): Promise<PurgePhotoCdnCacheResult> {
  const parsedId = photoIdSchema.safeParse(photoId);
  if (!parsedId.success) {
    throw fromZodError(parsedId.error, "Invalid photo ID for CDN cache purge");
  }

  let prefix: string;
  try {
    prefix = buildCdnPurgePrefix(config.publicBaseUrl, parsedId.data);
  } catch (error) {
    throw validationError(
      error instanceof Error ? error.message : "Invalid CDN base URL for purge",
    );
  }

  const prefixes = [prefix];
  const cloudflareResultId = await executeCloudflarePurge({ prefixes }, config, options);

  return {
    purged: true,
    prefixes,
    ...(cloudflareResultId ? { cloudflareResultId } : {}),
  };
}

/**
 * Purges explicit public CDN URLs in batches of 30 via Cloudflare's `purge_cache` API.
 */
export async function purgeCdnUrls(
  urls: readonly string[],
  config: CdnPurgeConfig,
  options?: CdnPurgeOptions,
): Promise<PurgeCdnUrlsResult> {
  if (urls.length === 0) {
    return {
      purged: false,
      files: [],
      batches: 0,
      cloudflareResultIds: [],
    };
  }

  let expectedHost: string;
  try {
    expectedHost = normalizeCdnBaseUrl(config.publicBaseUrl).host.toLowerCase();
  } catch (error) {
    throw validationError(
      error instanceof Error ? error.message : "Invalid CDN base URL for purge",
    );
  }

  const validatedUrls: string[] = [];
  for (const rawUrl of urls) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      throw validationError(`Invalid CDN URL for purge: '${rawUrl}'`);
    }

    const hostname = parsedUrl.hostname.toLowerCase();
    if (
      parsedUrl.protocol !== "https:" ||
      hostname === "r2.dev" ||
      hostname.endsWith(".r2.dev") ||
      parsedUrl.host.toLowerCase() !== expectedHost
    ) {
      throw validationError(`URL host or scheme is not allowed for CDN purge: '${rawUrl}'`);
    }

    const objectKey = parsedUrl.pathname.replace(/^\/+/, "");
    const parsedKey = publicPhotoKeySchema.safeParse(objectKey);
    if (!parsedKey.success) {
      throw validationError(`CDN purge URL must target a valid public/photos/ object: '${rawUrl}'`);
    }

    validatedUrls.push(`${parsedUrl.origin}/${parsedKey.data}${parsedUrl.search}`);
  }

  const cloudflareResultIds: string[] = [];
  let batches = 0;

  for (let offset = 0; offset < validatedUrls.length; offset += MAX_FILES_PER_PURGE_BATCH) {
    const batch = validatedUrls.slice(offset, offset + MAX_FILES_PER_PURGE_BATCH);
    const resultId = await executeCloudflarePurge({ files: batch }, config, options);
    batches += 1;
    if (resultId) {
      cloudflareResultIds.push(resultId);
    }
  }

  return {
    purged: true,
    files: validatedUrls,
    batches,
    cloudflareResultIds,
  };
}
