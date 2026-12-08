/**
 * Utility functions for Redis connection URL parsing and formatting.
 * Safe for both Client and Server components (no Node.js/ioredis dependencies).
 */

export const DEFAULT_REDIS_DB = "2";
export const DEFAULT_REDIS_KEY_PREFIX = "surat-ijin:";
export const MIN_REDIS_DB = 0;
export const MAX_REDIS_DB = 15;

export interface RedisConnectionConfig {
  host: string;
  port: string;
  password: string;
  db: string;
}

/**
 * Normalizes a Redis logical database index (0-15).
 */
export function normalizeRedisDb(
  rawDb: string | number | null | undefined,
  fallback = DEFAULT_REDIS_DB
): string {
  if (rawDb === null || rawDb === undefined) {
    return fallback;
  }

  const trimmed = String(rawDb).trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return fallback;
  }

  const parsed = Number.parseInt(trimmed, 10);
  if (parsed >= MIN_REDIS_DB && parsed <= MAX_REDIS_DB) {
    return String(parsed);
  }

  return fallback;
}

/**
 * Sanitizes a Redis key prefix so it cannot break Redis key/pattern matching
 * and always ends with a single colon separator.
 */
export function normalizeRedisKeyPrefix(rawPrefix?: string | null): string {
  if (!rawPrefix) {
    return DEFAULT_REDIS_KEY_PREFIX;
  }

  const sanitized = rawPrefix
    .trim()
    .replace(/[\s*?\[\]\r\n\0]/g, "")
    .replace(/^:+/, "")
    .replace(/:+$/, "");

  return sanitized ? `${sanitized}:` : DEFAULT_REDIS_KEY_PREFIX;
}

/**
 * Validates that any database path segment in a Redis URI is an integer in 0-15.
 */
export function validateRedisDbPath(rawUrl: string): { valid: boolean; error?: string } {
  const clean = rawUrl.trim();
  if (!clean) {
    return { valid: false, error: "URL Redis tidak boleh kosong." };
  }

  const extractDbError = (dbSegment: string): { valid: boolean; error?: string } => {
    if (!dbSegment) {
      return { valid: true };
    }
    if (!/^\d+$/.test(dbSegment)) {
      return {
        valid: false,
        error: "Index database Redis harus berupa angka antara 0 hingga 15.",
      };
    }
    const parsed = Number.parseInt(dbSegment, 10);
    if (parsed < MIN_REDIS_DB || parsed > MAX_REDIS_DB) {
      return {
        valid: false,
        error: "Index database Redis harus berupa angka antara 0 hingga 15.",
      };
    }
    return { valid: true };
  };

  try {
    const hasScheme = clean.startsWith("redis://") || clean.startsWith("rediss://");
    const parsed = new URL(hasScheme ? clean : `redis://${clean}`);
    const rawPath = parsed.pathname.replace(/^\/+/, "");
    if (!rawPath) {
      return { valid: true };
    }
    // Reject extra nested path segments like /2/extra
    if (rawPath.includes("/")) {
      return {
        valid: false,
        error: "Index database Redis harus berupa angka antara 0 hingga 15.",
      };
    }
    return extractDbError(rawPath);
  } catch {
    const match = clean.match(/^(?:rediss?:\/\/)?(?:[^:]*:[^@]+@)?[^:/]+(?::\d+)?(?:\/([^?#]*))?/);
    const rawPath = match?.[1]?.replace(/^\/+/, "") ?? "";
    if (rawPath.includes("/")) {
      return {
        valid: false,
        error: "Index database Redis harus berupa angka antara 0 hingga 15.",
      };
    }
    return extractDbError(rawPath);
  }
}

/**
 * Parses a Redis connection string into individual connection fields.
 * Handles standard formats:
 * - redis://:password@host:port/db
 * - redis://user:password@host:port/db
 * - redis://host:port/db
 * - redis://host:port (preserves db "0" for existing URIs without path)
 * - host:port or raw IP
 */
export function parseRedisConnection(rawUrl: string | null | undefined): RedisConnectionConfig {
  const defaultConfig: RedisConnectionConfig = {
    host: "127.0.0.1",
    port: "6379",
    password: "",
    db: DEFAULT_REDIS_DB,
  };

  if (!rawUrl || !rawUrl.trim()) {
    return defaultConfig;
  }

  const clean = rawUrl.trim();

  try {
    const hasScheme = clean.startsWith("redis://") || clean.startsWith("rediss://");
    const parsed = new URL(hasScheme ? clean : `redis://${clean}`);
    const host = parsed.hostname || defaultConfig.host;
    const port = parsed.port || defaultConfig.port;
    const password = parsed.password ? decodeURIComponent(parsed.password) : "";
    const rawPathDb = parsed.pathname.replace(/^\/+/, "").split("/")[0];
    const db = rawPathDb ? normalizeRedisDb(rawPathDb, "0") : "0";

    return { host, port, password, db };
  } catch {
    // Regex fallback for non-standard URI schemes
    const match = clean.match(
      /^(?:rediss?:\/\/)?(?:[^:]*:([^@]+)@)?([^:/]+)(?::(\d+))?(?:\/([^?#/\s]+))?/
    );
    if (match) {
      return {
        host: match[2] || defaultConfig.host,
        port: match[3] || defaultConfig.port,
        password: match[1] ? decodeURIComponent(match[1]) : "",
        db: match[4] ? normalizeRedisDb(match[4], "0") : "0",
      };
    }
    return defaultConfig;
  }
}

/**
 * Assembles individual host, port, password, and db index fields into a standard Redis URI.
 */
export function buildRedisUrl(
  host: string,
  port: string,
  password?: string,
  db?: string | number
): string {
  const cleanHost = host.trim() || "127.0.0.1";
  const cleanPort = port.trim() || "6379";
  const cleanPass = password?.trim() || "";
  const cleanDb = normalizeRedisDb(db, DEFAULT_REDIS_DB);

  if (cleanPass) {
    return `redis://:${encodeURIComponent(cleanPass)}@${cleanHost}:${cleanPort}/${cleanDb}`;
  }

  return `redis://${cleanHost}:${cleanPort}/${cleanDb}`;
}

/**
 * Produces a masked representation of the Redis URL for UI preview (hiding plain password).
 */
export function formatMaskedRedisUrl(
  host: string,
  port: string,
  password?: string,
  db?: string | number
): string {
  const cleanHost = host.trim() || "127.0.0.1";
  const cleanPort = port.trim() || "6379";
  const cleanPass = password?.trim() || "";
  const cleanDb = normalizeRedisDb(db, DEFAULT_REDIS_DB);

  if (cleanPass) {
    return `redis://:••••••••@${cleanHost}:${cleanPort}/${cleanDb}`;
  }

  return `redis://${cleanHost}:${cleanPort}/${cleanDb}`;
}
