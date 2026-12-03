import "server-only";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { buildPrivateStagingKey } from "@/lib/cdn";
import {
  type AllowedUploadMimeType,
  type PresignBatchUploadRequestInput,
  type PresignUploadRequestInput,
  type UploadVariantKind,
  presignBatchUploadRequestSchema,
  presignUploadRequestSchema,
} from "@/lib/schemas/uploads";
import type { R2S3Config } from "@/server/env";
import { fromZodError } from "@/server/errors";

export interface R2S3ClientOptions {
  endpoint?: string;
  forcePathStyle?: boolean;
}

export interface PresignUploadOptions extends R2S3ClientOptions {
  client?: S3Client;
  now?: Date;
}

export interface PresignedUploadResult {
  variant: UploadVariantKind;
  key: string;
  url: string;
  method: "PUT";
  headers: Readonly<Record<"Content-Type", AllowedUploadMimeType>>;
  contentLength: number;
  expiresAt: string;
}

export interface PresignedUploadBatchResult {
  photoId: string;
  uploads: PresignedUploadResult[];
}

/**
 * Instantiates a stateless S3-compatible client configured for Cloudflare R2 (`region: "auto"`).
 */
export function createR2S3Client(config: R2S3Config, options?: R2S3ClientOptions): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: options?.endpoint ?? `https://${config.accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: options?.forcePathStyle ?? false,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    // Avoid default CRC32 checksum query/header injection incompatible with browser R2 presigned PUTs.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

async function signStagingPutObject(
  client: S3Client,
  config: R2S3Config,
  params: {
    photoId: string;
    variant: UploadVariantKind;
    mimeType: AllowedUploadMimeType;
    sizeBytes: number;
    expiresInSeconds: number;
  },
  now: Date,
): Promise<PresignedUploadResult> {
  const key = buildPrivateStagingKey(params.photoId, params.variant, params.mimeType);
  const command = new PutObjectCommand({
    Bucket: config.bucketName,
    Key: key,
    ContentType: params.mimeType,
    ContentLength: params.sizeBytes,
  });

  // Sign content-type and content-length into the URL; browsers send Content-Length automatically.
  const url = await getSignedUrl(client, command, {
    expiresIn: params.expiresInSeconds,
    signingDate: now,
    signableHeaders: new Set(["content-type", "content-length"]),
  });

  return {
    variant: params.variant,
    key,
    url,
    method: "PUT",
    headers: { "Content-Type": params.mimeType },
    contentLength: params.sizeBytes,
    expiresAt: new Date(now.getTime() + params.expiresInSeconds * 1000).toISOString(),
  };
}

/**
 * Generates a tightly scoped presigned PUT URL under `private/staging/<photoId>/`.
 */
export async function createPresignedUploadUrl(
  input: PresignUploadRequestInput,
  config: R2S3Config,
  options?: PresignUploadOptions,
): Promise<PresignedUploadResult> {
  const parsed = presignUploadRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw fromZodError(parsed.error, "Invalid presigned upload request");
  }

  const client = options?.client ?? createR2S3Client(config, options);
  const now = options?.now ?? new Date();

  return signStagingPutObject(client, config, parsed.data, now);
}

/**
 * Generates presigned PUT URLs for a validated batch of variants under `private/staging/<photoId>/`.
 */
export async function createPresignedUploadBatch(
  input: PresignBatchUploadRequestInput,
  config: R2S3Config,
  options?: PresignUploadOptions,
): Promise<PresignedUploadBatchResult> {
  const parsed = presignBatchUploadRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw fromZodError(parsed.error, "Invalid presigned upload batch request");
  }

  const client = options?.client ?? createR2S3Client(config, options);
  const now = options?.now ?? new Date();

  const uploads = await Promise.all(
    parsed.data.files.map((file) =>
      signStagingPutObject(
        client,
        config,
        {
          photoId: parsed.data.photoId,
          variant: file.variant,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          expiresInSeconds: parsed.data.expiresInSeconds,
        },
        now,
      ),
    ),
  );

  return {
    photoId: parsed.data.photoId,
    uploads,
  };
}
