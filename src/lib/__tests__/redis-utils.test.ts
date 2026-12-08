import { describe, it, expect } from "vitest";
import {
  parseRedisConnection,
  buildRedisUrl,
  formatMaskedRedisUrl,
  normalizeRedisDb,
  normalizeRedisKeyPrefix,
  validateRedisDbPath,
  DEFAULT_REDIS_DB,
  DEFAULT_REDIS_KEY_PREFIX,
} from "../redis-utils";

describe("Redis Connection Utilities", () => {
  describe("parseRedisConnection", () => {
    it("should parse standard URI without explicit db as db 0 for backward compatibility", () => {
      const res = parseRedisConnection("redis://127.0.0.1:6379");
      expect(res).toEqual({
        host: "127.0.0.1",
        port: "6379",
        password: "",
        db: "0",
      });
    });

    it("should parse URI with explicit db index", () => {
      const res = parseRedisConnection("redis://127.0.0.1:6379/3");
      expect(res).toEqual({
        host: "127.0.0.1",
        port: "6379",
        password: "",
        db: "3",
      });
    });

    it("should fallback out-of-range db path in URI to db 0", () => {
      const res = parseRedisConnection("redis://127.0.0.1:6379/99");
      expect(res).toEqual({
        host: "127.0.0.1",
        port: "6379",
        password: "",
        db: "0",
      });
    });

    it("should parse URI with password redis://:mysecret@192.168.47.20:6379/4", () => {
      const res = parseRedisConnection("redis://:mysecret@192.168.47.20:6379/4");
      expect(res).toEqual({
        host: "192.168.47.20",
        port: "6379",
        password: "mysecret",
        db: "4",
      });
    });

    it("should parse URI with default user and password", () => {
      const res = parseRedisConnection("redis://default:mysecret@10.0.0.5:6380");
      expect(res).toEqual({
        host: "10.0.0.5",
        port: "6380",
        password: "mysecret",
        db: "0",
      });
    });

    it("should default fresh/empty config to DEFAULT_REDIS_DB (2)", () => {
      expect(parseRedisConnection("")).toEqual({
        host: "127.0.0.1",
        port: "6379",
        password: "",
        db: DEFAULT_REDIS_DB,
      });
      expect(parseRedisConnection(null)).toEqual({
        host: "127.0.0.1",
        port: "6379",
        password: "",
        db: "2",
      });
    });
  });

  describe("normalizeRedisDb & normalizeRedisKeyPrefix", () => {
    it("should accept db index 0-15 and fallback otherwise", () => {
      expect(normalizeRedisDb("0")).toBe("0");
      expect(normalizeRedisDb(15)).toBe("15");
      expect(normalizeRedisDb("")).toBe(DEFAULT_REDIS_DB);
      expect(normalizeRedisDb("16")).toBe(DEFAULT_REDIS_DB);
      expect(normalizeRedisDb("-1")).toBe(DEFAULT_REDIS_DB);
      expect(normalizeRedisDb("abc", "0")).toBe("0");
    });

    it("should normalize key prefix safely with single trailing colon", () => {
      expect(normalizeRedisKeyPrefix(undefined)).toBe(DEFAULT_REDIS_KEY_PREFIX);
      expect(normalizeRedisKeyPrefix("")).toBe("surat-ijin:");
      expect(normalizeRedisKeyPrefix("  ::my-app*:: ")).toBe("my-app:");
      expect(normalizeRedisKeyPrefix("app_one:prod:")).toBe("app_one:prod:");
    });
  });

  describe("validateRedisDbPath", () => {
    it("should accept valid URIs with db 0-15 or no db path", () => {
      expect(validateRedisDbPath("redis://127.0.0.1:6379")).toEqual({ valid: true });
      expect(validateRedisDbPath("redis://127.0.0.1:6379/2")).toEqual({ valid: true });
      expect(validateRedisDbPath("redis://:pass@127.0.0.1:6379/15")).toEqual({ valid: true });
    });

    it("should reject invalid or out-of-range db path segments", () => {
      expect(validateRedisDbPath("redis://127.0.0.1:6379/16").valid).toBe(false);
      expect(validateRedisDbPath("redis://127.0.0.1:6379/abc").valid).toBe(false);
      expect(validateRedisDbPath("redis://127.0.0.1:6379/2/extra").valid).toBe(false);
    });
  });

  describe("buildRedisUrl", () => {
    it("should assemble clean URL with default db 2 when db omitted", () => {
      const url = buildRedisUrl("192.168.1.50", "6379");
      expect(url).toBe("redis://192.168.1.50:6379/2");
    });

    it("should assemble URL with explicit db and encoded password", () => {
      const url = buildRedisUrl("192.168.1.50", "6379", "p@ssword!#", "5");
      expect(url).toBe("redis://:p%40ssword!%23@192.168.1.50:6379/5");
    });

    it("should fallback to 127.0.0.1:6379/2 if empty", () => {
      const url = buildRedisUrl("", "");
      expect(url).toBe("redis://127.0.0.1:6379/2");
    });
  });

  describe("formatMaskedRedisUrl", () => {
    it("should show plain URL with db when password is empty", () => {
      const masked = formatMaskedRedisUrl("127.0.0.1", "6379", "", "2");
      expect(masked).toBe("redis://127.0.0.1:6379/2");
    });

    it("should mask password and include db when present", () => {
      const masked = formatMaskedRedisUrl("192.168.47.20", "6379", "mysecret", "7");
      expect(masked).toBe("redis://:••••••••@192.168.47.20:6379/7");
    });
  });
});
