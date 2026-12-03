import { Buffer } from "node:buffer";

interface StoredR2Entry {
  key: string;
  data: Uint8Array;
  version: string;
  etag: string;
  uploaded: Date;
  httpMetadata?: R2HTTPMetadata;
  customMetadata?: Record<string, string>;
  storageClass: string;
}

export interface InMemoryR2BucketOptions {
  shouldFailGet?: (key: string) => boolean;
  shouldFailPut?: (key: string) => boolean;
  shouldFailDelete?: (keys: string[]) => boolean;
  beforePut?: (key: string) => void | Promise<void>;
}

function normalizeHttpMetadata(
  metadata: R2HTTPMetadata | Headers | undefined,
): R2HTTPMetadata | undefined {
  if (!metadata) return undefined;
  if (metadata instanceof Headers) {
    return {
      contentType: metadata.get("content-type") ?? undefined,
      contentLanguage: metadata.get("content-language") ?? undefined,
      contentDisposition: metadata.get("content-disposition") ?? undefined,
      contentEncoding: metadata.get("content-encoding") ?? undefined,
      cacheControl: metadata.get("cache-control") ?? undefined,
    };
  }
  return { ...metadata };
}

async function valueToUint8Array(
  value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null,
): Promise<Uint8Array> {
  if (value === null) return new Uint8Array(0);
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(
      value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength),
    );
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return new Uint8Array(await value.arrayBuffer());
  }

  const reader = (value as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;

  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    if (chunk) {
      const normalized = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      chunks.push(normalized);
      totalLength += normalized.byteLength;
    }
  }

  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function createR2ObjectMeta(entry: StoredR2Entry): R2Object {
  const checksums: R2Checksums = {
    toJSON: () => ({}),
  };

  return {
    key: entry.key,
    version: entry.version,
    size: entry.data.byteLength,
    etag: entry.etag,
    httpEtag: `"${entry.etag}"`,
    checksums,
    uploaded: entry.uploaded,
    httpMetadata: entry.httpMetadata,
    customMetadata: entry.customMetadata,
    storageClass: entry.storageClass,
    writeHttpMetadata(headers: Headers) {
      if (!entry.httpMetadata) return;
      if (entry.httpMetadata.contentType) {
        headers.set("content-type", entry.httpMetadata.contentType);
      }
      if (entry.httpMetadata.cacheControl) {
        headers.set("cache-control", entry.httpMetadata.cacheControl);
      }
      if (entry.httpMetadata.contentDisposition) {
        headers.set("content-disposition", entry.httpMetadata.contentDisposition);
      }
      if (entry.httpMetadata.contentEncoding) {
        headers.set("content-encoding", entry.httpMetadata.contentEncoding);
      }
      if (entry.httpMetadata.contentLanguage) {
        headers.set("content-language", entry.httpMetadata.contentLanguage);
      }
    },
  };
}

function createR2ObjectBody(entry: StoredR2Entry): R2ObjectBody {
  const base = createR2ObjectMeta(entry);
  let used = false;

  const createStream = (): ReadableStream<Uint8Array> => {
    const payload = entry.data.slice();
    return new ReadableStream<Uint8Array>({
      start(controller) {
        used = true;
        if (payload.byteLength > 0) {
          controller.enqueue(payload);
        }
        controller.close();
      },
    });
  };

  return {
    ...base,
    writeHttpMetadata: base.writeHttpMetadata,
    get body() {
      return createStream();
    },
    get bodyUsed() {
      return used;
    },
    async arrayBuffer() {
      used = true;
      return entry.data.slice().buffer;
    },
    async bytes() {
      used = true;
      return entry.data.slice();
    },
    async text() {
      used = true;
      return new TextDecoder().decode(entry.data);
    },
    async json<T>() {
      used = true;
      return JSON.parse(new TextDecoder().decode(entry.data)) as T;
    },
    async blob() {
      used = true;
      return new Blob([entry.data.slice()], {
        type: entry.httpMetadata?.contentType ?? "application/octet-stream",
      });
    },
  };
}

/**
 * In-memory R2Bucket test double implementing stream reads, metadata, and paginated list.
 */
export class InMemoryR2Bucket implements R2Bucket {
  private readonly store = new Map<string, StoredR2Entry>();
  private readonly shouldFailGet?: (key: string) => boolean;
  private readonly shouldFailPut?: (key: string) => boolean;
  private readonly shouldFailDelete?: (keys: string[]) => boolean;
  private readonly beforePut?: (key: string) => void | Promise<void>;
  private versionCounter = 0;

  constructor(options: InMemoryR2BucketOptions = {}) {
    this.shouldFailGet = options.shouldFailGet;
    this.shouldFailPut = options.shouldFailPut;
    this.shouldFailDelete = options.shouldFailDelete;
    this.beforePut = options.beforePut;
  }

  async head(key: string): Promise<R2Object | null> {
    const entry = this.store.get(key);
    return entry ? createR2ObjectMeta(entry) : null;
  }

  async get(
    key: string,
    options: R2GetOptions & { onlyIf: R2Conditional | Headers },
  ): Promise<R2ObjectBody | R2Object | null>;
  async get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null>;
  async get(key: string): Promise<R2ObjectBody | null> {
    if (this.shouldFailGet?.(key)) {
      throw new Error(`Simulated R2 get failure for key: ${key}`);
    }
    const entry = this.store.get(key);
    return entry ? createR2ObjectBody(entry) : null;
  }

  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
    options: R2PutOptions & { onlyIf: R2Conditional | Headers },
  ): Promise<R2Object | null>;
  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
    options?: R2PutOptions,
  ): Promise<R2Object>;
  async put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
    options?: R2PutOptions,
  ): Promise<R2Object | null> {
    if (this.beforePut) {
      await this.beforePut(key);
    }

    if (this.shouldFailPut?.(key)) {
      throw new Error(`Simulated R2 put failure for key: ${key}`);
    }

    const data = await valueToUint8Array(value);

    const onlyIf = options?.onlyIf;
    if (onlyIf) {
      const etagDoesNotMatch =
        onlyIf instanceof Headers ? onlyIf.get("if-none-match") : onlyIf.etagDoesNotMatch;
      if (etagDoesNotMatch === "*" && this.store.has(key)) {
        return null;
      }
    }

    this.versionCounter += 1;
    const version = `v${this.versionCounter}`;
    const etag = Buffer.from(`${key}:${version}:${data.byteLength}`).toString("hex").slice(0, 32);

    const entry: StoredR2Entry = {
      key,
      data,
      version,
      etag,
      uploaded: new Date(),
      httpMetadata: normalizeHttpMetadata(options?.httpMetadata),
      customMetadata: options?.customMetadata ? { ...options.customMetadata } : undefined,
      storageClass: options?.storageClass ?? "Standard",
    };

    this.store.set(key, entry);
    return createR2ObjectMeta(entry);
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    if (this.shouldFailDelete?.(list)) {
      throw new Error(`Simulated R2 delete failure for keys: ${list.join(", ")}`);
    }
    for (const key of list) {
      this.store.delete(key);
    }
  }

  async list(options?: R2ListOptions): Promise<R2Objects> {
    const prefix = options?.prefix ?? "";
    const limit = Math.max(1, options?.limit ?? 1000);
    const startAfter = options?.cursor ? Number.parseInt(options.cursor, 10) : 0;

    const matchingKeys = Array.from(this.store.keys())
      .filter((key) => key.startsWith(prefix))
      .sort();

    const slice = matchingKeys.slice(startAfter, startAfter + limit);
    const nextIndex = startAfter + slice.length;
    const objects = slice
      .map((key) => this.store.get(key))
      .filter((entry): entry is StoredR2Entry => entry !== undefined)
      .map((entry) => createR2ObjectMeta(entry));

    if (nextIndex < matchingKeys.length) {
      return {
        objects,
        delimitedPrefixes: [],
        truncated: true,
        cursor: String(nextIndex),
      };
    }

    return {
      objects,
      delimitedPrefixes: [],
      truncated: false,
    };
  }

  createMultipartUpload(): Promise<R2MultipartUpload> {
    return Promise.reject(new Error("Multipart upload is not implemented in InMemoryR2Bucket"));
  }

  resumeMultipartUpload(): R2MultipartUpload {
    throw new Error("Multipart upload is not implemented in InMemoryR2Bucket");
  }

  keys(): string[] {
    return Array.from(this.store.keys()).sort();
  }
}
