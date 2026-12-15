import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { z } from "zod";
import { normalizeCdnBaseUrl } from "@/lib/cdn";
import { AppError, configurationError } from "./errors";

const DEFAULT_PUBLIC_CDN_BASE_URL = "https://cdn.polaris.andypr.dev";

export const R2_BUCKET_NAMES = ["polaris-dev", "polaris-prod"] as const;
export type PolarisBucketName = (typeof R2_BUCKET_NAMES)[number];

const EXPECTED_CDN_HOST_BY_BUCKET: Readonly<Record<PolarisBucketName, string>> = {
  "polaris-dev": "cdn-dev.polaris.andypr.dev",
  "polaris-prod": "cdn.polaris.andypr.dev",
};

/**
 * Runtime environment combining Wrangler-generated bindings (`CloudflareEnv`) with secrets.
 */
export interface PolarisRuntimeEnv extends CloudflareEnv {
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  CF_ZONE_ID?: string;
  CF_CACHE_PURGE_API_TOKEN?: string;
}

/**
 * Permissive runtime environment input allowing unvalidated strings in tests and boundaries.
 */
export type PolarisEnvInput = {
  [K in keyof PolarisRuntimeEnv]?: PolarisRuntimeEnv[K] extends string
    ? string
    : PolarisRuntimeEnv[K];
};

export interface R2S3Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: PolarisBucketName;
  publicBaseUrl: string;
}

export interface CdnPurgeConfig {
  zoneId: string;
  apiToken: string;
  publicBaseUrl: string;
}

const nonEmptyEnvString = z.string().trim().min(1);
const r2AccountIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9-]{8,64}$/);
const bucketNameSchema = z.enum(R2_BUCKET_NAMES);

function readRequiredVar(value: unknown, varName: string): string {
  const parsed = nonEmptyEnvString.safeParse(value);
  if (!parsed.success) {
    throw configurationError(`Missing or invalid environment configuration: ${varName}`, {
      variable: varName,
    });
  }
  return parsed.data;
}

function readNormalizedCdnBaseUrl(value: unknown): URL {
  const raw = readRequiredVar(value, "R2_PUBLIC_BASE_URL");
  try {
    return normalizeCdnBaseUrl(raw);
  } catch (error) {
    throw configurationError(
      error instanceof Error ? error.message : "Invalid R2_PUBLIC_BASE_URL configuration",
      { variable: "R2_PUBLIC_BASE_URL" },
    );
  }
}

function assertBucketMatchesCdnHost(rawBucketName: unknown, normalizedUrl: URL): PolarisBucketName {
  const parsedBucket = bucketNameSchema.safeParse(rawBucketName);
  if (!parsedBucket.success) {
    throw configurationError("Missing or invalid environment configuration: R2_BUCKET_NAME", {
      variable: "R2_BUCKET_NAME",
    });
  }

  const expectedHost = EXPECTED_CDN_HOST_BY_BUCKET[parsedBucket.data];
  if (normalizedUrl.host.toLowerCase() !== expectedHost) {
    throw configurationError(
      `R2_BUCKET_NAME '${parsedBucket.data}' does not match R2_PUBLIC_BASE_URL host '${normalizedUrl.host}'`,
      { variable: "R2_PUBLIC_BASE_URL" },
    );
  }

  return parsedBucket.data;
}

/**
 * Resolves the `R2_BUCKET` Workers binding or throws a configuration error.
 */
export function resolveR2BucketBinding(env: PolarisEnvInput): R2Bucket {
  if (!env.R2_BUCKET) {
    throw configurationError("Cloudflare R2 binding 'R2_BUCKET' is not configured", {
      binding: "R2_BUCKET",
    });
  }
  return env.R2_BUCKET;
}

/**
 * Validates and extracts S3-compatible R2 credentials and environment-isolated bucket settings.
 */
export function resolveR2S3Config(env: PolarisEnvInput): R2S3Config {
  const parsedAccountId = r2AccountIdSchema.safeParse(env.R2_ACCOUNT_ID);
  if (!parsedAccountId.success) {
    throw configurationError("Missing or invalid environment configuration: R2_ACCOUNT_ID", {
      variable: "R2_ACCOUNT_ID",
    });
  }
  const accountId = parsedAccountId.data;
  const accessKeyId = readRequiredVar(env.R2_ACCESS_KEY_ID, "R2_ACCESS_KEY_ID");
  const secretAccessKey = readRequiredVar(env.R2_SECRET_ACCESS_KEY, "R2_SECRET_ACCESS_KEY");

  const normalizedUrl = readNormalizedCdnBaseUrl(env.R2_PUBLIC_BASE_URL);
  const bucketName = assertBucketMatchesCdnHost(env.R2_BUCKET_NAME, normalizedUrl);

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicBaseUrl: normalizedUrl.origin,
  };
}

/**
 * Validates and extracts Cloudflare Zone Cache Purge credentials and public CDN base URL.
 */
export function resolveCdnPurgeConfig(env: PolarisEnvInput): CdnPurgeConfig {
  const zoneId = readRequiredVar(env.CF_ZONE_ID, "CF_ZONE_ID");
  const apiToken = readRequiredVar(env.CF_CACHE_PURGE_API_TOKEN, "CF_CACHE_PURGE_API_TOKEN");
  const normalizedUrl = readNormalizedCdnBaseUrl(env.R2_PUBLIC_BASE_URL);

  if (env.R2_BUCKET_NAME !== undefined) {
    assertBucketMatchesCdnHost(env.R2_BUCKET_NAME, normalizedUrl);
  }

  return {
    zoneId,
    apiToken,
    publicBaseUrl: normalizedUrl.origin,
  };
}

/**
 * Resolves the active Cloudflare Workers runtime environment for the current request.
 */
export async function getRuntimeEnv(): Promise<PolarisRuntimeEnv> {
  const { env } = await getCloudflareContext({ async: true });
  return env as PolarisRuntimeEnv;
}

/**
 * Resolves the active `R2_BUCKET` binding from the OpenNext request context.
 */
export async function getR2Bucket(): Promise<R2Bucket> {
  const env = await getRuntimeEnv();
  return resolveR2BucketBinding(env);
}

/**
 * Resolves validated R2 S3-compatible configuration from the OpenNext request context.
 */
export async function getR2S3Config(): Promise<R2S3Config> {
  const env = await getRuntimeEnv();
  return resolveR2S3Config(env);
}

/**
 * Resolves and validates the public R2 CDN base URL without exposing `*.r2.dev` origins.
 */
export function resolvePublicCdnBaseUrl(env?: PolarisEnvInput): string {
  const raw =
    env !== undefined
      ? env.R2_PUBLIC_BASE_URL
      : (process.env.R2_PUBLIC_BASE_URL ?? process.env.NEXT_PUBLIC_CDN_BASE_URL);

  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_PUBLIC_CDN_BASE_URL;
  }

  try {
    return normalizeCdnBaseUrl(raw).origin;
  } catch (error) {
    throw configurationError(
      error instanceof Error ? error.message : "Invalid R2_PUBLIC_BASE_URL configuration",
      { variable: "R2_PUBLIC_BASE_URL" },
    );
  }
}

/**
 * Resolves the active public R2 CDN base URL from the OpenNext runtime context or process fallback.
 */
export async function getPublicCdnBaseUrl(): Promise<string> {
  try {
    const env = await getRuntimeEnv();
    return resolvePublicCdnBaseUrl(env);
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    return resolvePublicCdnBaseUrl();
  }
}

/**
 * Resolves validated Cloudflare CDN Cache Purge configuration from the OpenNext request context.
 */
export async function getCdnPurgeConfig(): Promise<CdnPurgeConfig> {
  const env = await getRuntimeEnv();
  return resolveCdnPurgeConfig(env);
}
