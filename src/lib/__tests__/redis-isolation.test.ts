import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Redis from "ioredis";
import {
  initializeRedis,
  disconnectRedis,
  getRedisClient,
  getRedisKeyPrefix,
  getRedisConnectionName,
  getCache,
  setCache,
  deleteCache,
  deleteCachePattern,
  redisIncr,
  _resetRedisStateForTesting,
} from "../redis";
import {
  checkRateLimit,
  recordFailedAttempt,
  resetRateLimit,
  _clearAllRateLimitsForTesting,
} from "../rate-limiter";

describe("Shared Redis Server Isolation (Live DB 15)", () => {
  const TEST_REDIS_URL = process.env.REDIS_TEST_URL || "redis://127.0.0.1:6379/15";
  const foreignKeys = [
    "cache:settings:global",
    "ratelimit:login:127.0.0.1",
    "other-app:cache:dashboard:class:1:all",
  ];

  let rawClient: Redis;
  let prefix: string;

  beforeEach(async () => {
    await disconnectRedis();
    _resetRedisStateForTesting();
    rawClient = new Redis(TEST_REDIS_URL);
    prefix = getRedisKeyPrefix();

    await initializeRedis(TEST_REDIS_URL);
    await deleteCachePattern("*");

    await rawClient.set("cache:settings:global", JSON.stringify({ app: "foreign-settings" }));
    await rawClient.set("ratelimit:login:127.0.0.1", "99");
    await rawClient.set(
      "other-app:cache:dashboard:class:1:all",
      JSON.stringify({ app: "other-app" })
    );
  });

  afterEach(async () => {
    try {
      await deleteCachePattern("*");
      await rawClient.del(...foreignKeys);
    } finally {
      await disconnectRedis();
      _resetRedisStateForTesting();
      rawClient.disconnect();
    }
  });

  it("prefixes physical Redis keys with app prefix and avoids double-prefixing", async () => {
    await setCache("cache:settings:global", { app: "surat-ijin" }, 60);
    await redisIncr("iso:counter", 60);

    const ownPhysical = await rawClient.get(`${prefix}cache:settings:global`);
    const foreignPhysical = await rawClient.get("cache:settings:global");
    const counterPhysical = await rawClient.get(`${prefix}iso:counter`);
    const doublePrefixed = await rawClient.get(`${prefix}${prefix}cache:settings:global`);

    expect(ownPhysical).toBe(JSON.stringify({ app: "surat-ijin" }));
    expect(foreignPhysical).toBe(JSON.stringify({ app: "foreign-settings" }));
    expect(counterPhysical).toBe("1");
    expect(doublePrefixed).toBeNull();
    expect(await getCache<{ app: string }>("cache:settings:global")).toEqual({
      app: "surat-ijin",
    });
  });

  it("isolates rate limiter reads, increments, and resets from foreign ratelimit keys", async () => {
    const res1 = await recordFailedAttempt("login:127.0.0.1", 5, 60_000);
    expect(res1.isBlocked).toBe(false);
    expect(res1.remainingAttempts).toBe(4);

    const check = await checkRateLimit("login:127.0.0.1", 5, 60_000);
    expect(check.isBlocked).toBe(false);
    expect(check.remainingAttempts).toBe(4);

    expect(await rawClient.get(`${prefix}ratelimit:login:127.0.0.1`)).toBe("1");
    expect(await rawClient.get("ratelimit:login:127.0.0.1")).toBe("99");

    await resetRateLimit("login:127.0.0.1");
    expect(await rawClient.get(`${prefix}ratelimit:login:127.0.0.1`)).toBeNull();
    expect(await rawClient.get("ratelimit:login:127.0.0.1")).toBe("99");
  });

  it("preserves foreign keys across deleteCache, deleteCachePattern('*'), and _clearAllRateLimitsForTesting", async () => {
    await setCache("cache:settings:global", { app: "surat-ijin" }, 60);
    await recordFailedAttempt("iso:rate", 5, 60_000);

    await deleteCache("cache:settings:global");
    expect(await rawClient.get("cache:settings:global")).toBe(
      JSON.stringify({ app: "foreign-settings" })
    );

    await _clearAllRateLimitsForTesting();
    expect(await rawClient.get("ratelimit:login:127.0.0.1")).toBe("99");

    await setCache("cache:dashboard:class:1:all", { own: true }, 60);
    const deleted = await deleteCachePattern("*");
    expect(deleted).toBe(1);

    expect(await rawClient.get("cache:settings:global")).toBe(
      JSON.stringify({ app: "foreign-settings" })
    );
    expect(await rawClient.get("ratelimit:login:127.0.0.1")).toBe("99");
    expect(await rawClient.get("other-app:cache:dashboard:class:1:all")).toBe(
      JSON.stringify({ app: "other-app" })
    );
  });

  it("deletes 150 prefixed bulk keys across SCAN pages without double-prefixing or deleting foreign/non-matching keys", async () => {
    const pipeline = rawClient.pipeline();
    for (let i = 0; i < 150; i++) {
      pipeline.set(`${prefix}iso:bulk:${i}`, JSON.stringify({ i }));
    }
    pipeline.set(`${prefix}iso:keep`, JSON.stringify({ keep: true }));
    await pipeline.exec();

    const deletedCount = await deleteCachePattern("iso:bulk:*");
    expect(deletedCount).toBe(150);

    expect(await getCache("iso:bulk:0")).toBeNull();
    expect(await getCache("iso:bulk:149")).toBeNull();
    expect(await getCache<{ keep: boolean }>("iso:keep")).toEqual({ keep: true });
    expect(await rawClient.get("cache:settings:global")).toBe(
      JSON.stringify({ app: "foreign-settings" })
    );
    expect(await rawClient.get("other-app:cache:dashboard:class:1:all")).toBe(
      JSON.stringify({ app: "other-app" })
    );
  });

  it("sets CLIENT connectionName and isolates logical DB index from sibling DB", async () => {
    const client = getRedisClient();
    expect(client).not.toBeNull();
    const clientName = await client!.client("GETNAME");
    expect(clientName).toBe(getRedisConnectionName());

    const currentDbMatch = TEST_REDIS_URL.match(/\/(\d+)(?:[?#].*)?$/);
    const siblingDb = currentDbMatch?.[1] === "14" ? "13" : "14";
    const siblingUrl = /\/\d+(?:[?#].*)?$/.test(TEST_REDIS_URL)
      ? TEST_REDIS_URL.replace(/\/\d+([?#].*)?$/, `/${siblingDb}$1`)
      : `${TEST_REDIS_URL.replace(/\/$/, "")}/${siblingDb}`;

    const rawSiblingClient = new Redis(siblingUrl);
    try {
      await setCache("iso:db:check", { db: "isolated" }, 60);
      expect(await rawClient.get(`${prefix}iso:db:check`)).toBe(
        JSON.stringify({ db: "isolated" })
      );
      expect(await rawSiblingClient.get(`${prefix}iso:db:check`)).toBeNull();
    } finally {
      rawSiblingClient.disconnect();
    }
  });
});
