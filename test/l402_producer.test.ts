/**
 * Tests for L402 Producer Tools + Service Discovery (blink-mcp).
 *
 * Covers:
 *   - l402_challenge_create: macaroon generation, wallet resolution
 *   - l402_payment_verify: preimage/HMAC/caveat verification
 *   - l402_search: directory and 402index search
 *
 * Run: node --import tsx/esm --test test/l402_producer.test.ts
 */

import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

// We test the exported functions directly from l402.ts
// For handleL402Tool tests, we mock the BlinkClient

const TEST_ROOT_KEY = Buffer.alloc(32, 0xab).toString("hex");

function makePaymentPair() {
  const preimage = crypto.randomBytes(32);
  const paymentHash = crypto
    .createHash("sha256")
    .update(preimage)
    .digest("hex");
  return { preimage: preimage.toString("hex"), paymentHash };
}

// ── l402_payment_verify via handleL402Tool ────────────────────────────────────

describe("l402_payment_verify", () => {
  let handleL402Tool: typeof import("../src/tools/l402.js").handleL402Tool;
  let origEnv: string | undefined;

  before(async () => {
    origEnv = process.env.BLINK_L402_ROOT_KEY;
    process.env.BLINK_L402_ROOT_KEY = TEST_ROOT_KEY;
    // Dynamic import to get fresh module with env set
    const mod = await import("../src/tools/l402.js");
    handleL402Tool = mod.handleL402Tool;
  });

  after(() => {
    if (origEnv !== undefined) process.env.BLINK_L402_ROOT_KEY = origEnv;
    else delete process.env.BLINK_L402_ROOT_KEY;
  });

  // Use a null client since verify doesn't need it
  const nullClient = {} as Parameters<typeof handleL402Tool>[0];

  it("returns error for missing token and macaroon", async () => {
    const result = (await handleL402Tool(nullClient, "l402_payment_verify", {
      preimage: "a".repeat(64),
    })) as Record<string, unknown>;
    assert.ok("error" in result);
  });

  it("returns error for invalid preimage format", async () => {
    const result = (await handleL402Tool(nullClient, "l402_payment_verify", {
      macaroon: "test",
      preimage: "tooshort",
    })) as Record<string, unknown>;
    assert.ok("error" in result);
    assert.ok((result.error as string).includes("64-character"));
  });

  it("returns error for token without colon", async () => {
    const result = (await handleL402Tool(nullClient, "l402_payment_verify", {
      token: "nocolon",
    })) as Record<string, unknown>;
    assert.ok("error" in result);
    assert.ok((result.error as string).includes("colon"));
  });

  it("returns valid=false for garbage macaroon with valid preimage format", async () => {
    const result = (await handleL402Tool(nullClient, "l402_payment_verify", {
      macaroon: "YQ",
      preimage: "0".repeat(64),
    })) as Record<string, unknown>;
    assert.equal(result.valid, false);
    assert.ok("error" in result);
  });
});

// ── l402_search via handleL402Tool ───────────────────────────────────────────

describe("l402_search", () => {
  let handleL402Tool: typeof import("../src/tools/l402.js").handleL402Tool;
  let origFetch: typeof globalThis.fetch;

  before(async () => {
    origFetch = globalThis.fetch;
    const mod = await import("../src/tools/l402.js");
    handleL402Tool = mod.handleL402Tool;
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  const nullClient = {} as Parameters<typeof handleL402Tool>[0];

  it("searches l402.directory by default", async () => {
    globalThis.fetch = (async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      assert.ok(urlStr.includes("l402.directory"));
      return {
        ok: true,
        json: async () => ({
          services: [
            { service_id: "abc", name: "Test", status: "live" },
          ],
        }),
      };
    }) as typeof fetch;

    const result = (await handleL402Tool(nullClient, "l402_search", {
      source: "directory",
      status: "live",
    })) as Record<string, unknown>;
    assert.equal(result.source, "l402.directory");
    assert.equal(result.count, 1);
  });

  it("searches 402index.io when source=402index", async () => {
    globalThis.fetch = (async (url: string | URL | Request) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      assert.ok(urlStr.includes("402index.io"));
      return {
        ok: true,
        json: async () => ({
          services: [
            {
              id: "uuid-1",
              name: "AI API",
              description: "LLM",
              price_sats: 10,
              health_status: "healthy",
            },
          ],
        }),
      };
    }) as typeof fetch;

    const result = (await handleL402Tool(nullClient, "l402_search", {
      source: "402index",
      status: "live",
    })) as Record<string, unknown>;
    assert.equal(result.source, "402index.io");
    assert.equal(result.count, 1);
  });

  it("filters 402index results by keyword", async () => {
    globalThis.fetch = (async () => ({
      ok: true,
      json: async () => ({
        services: [
          { id: "1", name: "Video Streaming", description: "Watch", category: "video" },
          { id: "2", name: "Data API", description: "Get data", category: "data" },
        ],
      }),
    })) as typeof fetch;

    const result = (await handleL402Tool(nullClient, "l402_search", {
      query: "video",
      source: "402index",
      status: "live",
    })) as { count: number; services: Array<{ name: string }> };
    assert.equal(result.count, 1);
    assert.equal(result.services[0].name, "Video Streaming");
  });
});

// ── l402_challenge_create via handleL402Tool ──────────────────────────────────

describe("l402_challenge_create", () => {
  let handleL402Tool: typeof import("../src/tools/l402.js").handleL402Tool;
  let origEnv: string | undefined;

  before(async () => {
    origEnv = process.env.BLINK_L402_ROOT_KEY;
    process.env.BLINK_L402_ROOT_KEY = TEST_ROOT_KEY;
    const mod = await import("../src/tools/l402.js");
    handleL402Tool = mod.handleL402Tool;
  });

  after(() => {
    if (origEnv !== undefined) process.env.BLINK_L402_ROOT_KEY = origEnv;
    else delete process.env.BLINK_L402_ROOT_KEY;
  });

  it("creates a challenge with mocked client", async () => {
    const fakeHash = "a".repeat(64);
    const fakeInvoice = "lnbc100n1fakeinvoice";

    const mockClient = {
      getWallets: async () => ({
        me: {
          defaultAccount: {
            wallets: [
              { id: "btc-wallet-1", walletCurrency: "BTC", balance: 100000 },
            ],
          },
        },
      }),
      createLnInvoice: async () => ({
        lnInvoiceCreate: {
          invoice: {
            paymentRequest: fakeInvoice,
            paymentHash: fakeHash,
            satoshis: 100,
          },
          errors: [],
        },
      }),
    } as unknown as Parameters<typeof handleL402Tool>[0];

    const result = (await handleL402Tool(
      mockClient,
      "l402_challenge_create",
      { amount_sats: 100 },
    )) as Record<string, unknown>;

    assert.equal(result.success, true);
    assert.ok(typeof result.header === "string");
    assert.ok((result.header as string).startsWith("L402 macaroon="));
    assert.ok((result.header as string).includes(`invoice="${fakeInvoice}"`));
    assert.equal(result.paymentHash, fakeHash);
    assert.equal(result.satoshis, 100);
    assert.ok(typeof result.macaroon === "string");
  });

  it("includes expiry and resource when provided", async () => {
    const fakeHash = "b".repeat(64);
    const mockClient = {
      getWallets: async () => ({
        me: {
          defaultAccount: {
            wallets: [{ id: "w1", walletCurrency: "BTC" }],
          },
        },
      }),
      createLnInvoice: async () => ({
        lnInvoiceCreate: {
          invoice: {
            paymentRequest: "lnbc500n1fake",
            paymentHash: fakeHash,
            satoshis: 500,
          },
          errors: [],
        },
      }),
    } as unknown as Parameters<typeof handleL402Tool>[0];

    const result = (await handleL402Tool(
      mockClient,
      "l402_challenge_create",
      { amount_sats: 500, expiry_seconds: 3600, resource: "/api/data" },
    )) as Record<string, unknown>;

    assert.equal(result.success, true);
    assert.ok(typeof result.expiresAt === "number");
    assert.equal(result.resource, "/api/data");
  });
});

// ── Required caveats (resource + expiry) ─────────────────────────────────────

type L402Module = typeof import("../src/tools/l402.js");

const ROOT_KEY_BUF = Buffer.from(TEST_ROOT_KEY, "hex");

// Hand-built macaroon: version 0x01 | paymentHash | TLV caveats | HMAC-SHA256.
function signRawMacaroon(
  paymentHash: string,
  caveats: Array<{ type: number; value: Buffer }>,
  rootKey: Buffer = ROOT_KEY_BUF,
): string {
  const tlv = caveats.map((c) => {
    const len = Buffer.alloc(2);
    len.writeUInt16BE(c.value.length);
    return Buffer.concat([Buffer.from([c.type]), len, c.value]);
  });
  const body = Buffer.concat([
    Buffer.from([0x01]),
    Buffer.from(paymentHash, "hex"),
    ...tlv,
  ]);
  const sig = crypto.createHmac("sha256", rootKey).update(body).digest();
  return Buffer.concat([body, sig]).toString("base64url");
}

function expiryCaveat(ts: number) {
  const value = Buffer.alloc(8);
  value.writeBigUInt64BE(BigInt(ts));
  return { type: 0x01, value };
}

function resourceCaveat(resource: string) {
  return { type: 0x02, value: Buffer.from(resource, "utf8") };
}

const nowSec = () => Math.floor(Date.now() / 1000);

describe("l402_payment_verify required caveats", () => {
  let mod: L402Module;
  let origEnv: string | undefined;
  const nullClient = {} as Parameters<L402Module["handleL402Tool"]>[0];

  before(async () => {
    origEnv = process.env.BLINK_L402_ROOT_KEY;
    process.env.BLINK_L402_ROOT_KEY = TEST_ROOT_KEY;
    mod = await import("../src/tools/l402.js");
  });

  after(() => {
    if (origEnv !== undefined) process.env.BLINK_L402_ROOT_KEY = origEnv;
    else delete process.env.BLINK_L402_ROOT_KEY;
  });

  function mint(opts: { expiresAt?: number | null; resource?: string | null }) {
    const pair = makePaymentPair();
    const macaroon = mod.createMacaroon({
      paymentHash: pair.paymentHash,
      rootKey: ROOT_KEY_BUF,
      expirySeconds: opts.expiresAt === undefined ? nowSec() + 600 : opts.expiresAt,
      resource: opts.resource ?? null,
    });
    return { macaroon, ...pair };
  }

  async function verify(args: Record<string, unknown>) {
    return (await mod.handleL402Tool(
      nullClient,
      "l402_payment_verify",
      args,
    )) as Record<string, unknown>;
  }

  it("accepts a scoped, matching, unexpired token", async () => {
    const t = mint({ resource: "/a" });
    const r = await verify({ token: `${t.macaroon}:${t.preimage}`, resource: "/a" });
    assert.equal(r.valid, true);
    assert.equal(r.caveatsValid, true);
    assert.equal("resourceMismatch" in r, false);
    assert.equal("missingExpiry" in r, false);
    assert.equal("invalidCaveat" in r, false);
  });

  it("accepts an unscoped token when no resource is requested", async () => {
    const t = mint({});
    const r = await verify({ macaroon: t.macaroon, preimage: t.preimage });
    assert.equal(r.valid, true);
    assert.equal(r.caveatsValid, true);
  });

  it("rejects a scoped token verified against a different resource", async () => {
    const t = mint({ resource: "/a" });
    const r = await verify({ token: `${t.macaroon}:${t.preimage}`, resource: "/b" });
    assert.equal(r.valid, false);
    assert.equal(r.caveatsValid, false);
    assert.equal(r.resourceMismatch, true);
    assert.equal(r.preimageValid, true);
    assert.equal(r.signatureValid, true);
  });

  it("rejects an unscoped token when a resource is requested", async () => {
    const t = mint({});
    const r = await verify({ token: `${t.macaroon}:${t.preimage}`, resource: "/a" });
    assert.equal(r.valid, false);
    assert.equal(r.caveatsValid, false);
    assert.equal(r.resourceMismatch, true);
  });

  it("rejects a scoped token verified without a resource", async () => {
    const t = mint({ resource: "/a" });
    const r = await verify({ token: `${t.macaroon}:${t.preimage}` });
    assert.equal(r.valid, false);
    assert.equal(r.caveatsValid, false);
    assert.equal(r.resourceMismatch, true);
  });

  it("rejects a paid, validly signed token with no expiry caveat", async () => {
    const t = mint({ expiresAt: null, resource: "/a" });
    const r = await verify({ token: `${t.macaroon}:${t.preimage}`, resource: "/a" });
    assert.equal(r.preimageValid, true);
    assert.equal(r.signatureValid, true);
    assert.equal(r.valid, false);
    assert.equal(r.caveatsValid, false);
    assert.equal(r.missingExpiry, true);
    assert.equal(r.expiresAt, null);
  });

  it("rejects an expired token", async () => {
    const t = mint({ expiresAt: nowSec() - 10, resource: "/a" });
    const r = await verify({ token: `${t.macaroon}:${t.preimage}`, resource: "/a" });
    assert.equal(r.valid, false);
    assert.equal(r.caveatsValid, false);
    assert.equal(r.expired, true);
  });

  it("rejects a wrong preimage", async () => {
    const t = mint({ resource: "/a" });
    const other = makePaymentPair();
    const r = await verify({ macaroon: t.macaroon, preimage: other.preimage, resource: "/a" });
    assert.equal(r.valid, false);
    assert.equal(r.preimageValid, false);
    assert.equal(r.caveatsValid, true);
  });

  it("rejects a token signed with another root key", async () => {
    const pair = makePaymentPair();
    const macaroon = signRawMacaroon(
      pair.paymentHash,
      [expiryCaveat(nowSec() + 600), resourceCaveat("/a")],
      Buffer.alloc(32, 0xcd),
    );
    const r = await verify({ macaroon, preimage: pair.preimage, resource: "/a" });
    assert.equal(r.valid, false);
    assert.equal(r.signatureValid, false);
  });

  it("rejects a token with an unknown caveat type", async () => {
    const pair = makePaymentPair();
    const macaroon = signRawMacaroon(pair.paymentHash, [
      expiryCaveat(nowSec() + 600),
      resourceCaveat("/a"),
      { type: 0x03, value: Buffer.from("x") },
    ]);
    const r = await verify({ macaroon, preimage: pair.preimage, resource: "/a" });
    assert.equal(r.signatureValid, true);
    assert.equal(r.preimageValid, true);
    assert.equal(r.valid, false);
    assert.equal(r.caveatsValid, false);
    assert.equal(r.invalidCaveat, true);
  });

  it("rejects a token with a repeated resource caveat", async () => {
    const pair = makePaymentPair();
    const macaroon = signRawMacaroon(pair.paymentHash, [
      expiryCaveat(nowSec() + 600),
      resourceCaveat("/a"),
      resourceCaveat("/b"),
    ]);
    for (const resource of ["/a", "/b"]) {
      const r = await verify({ macaroon, preimage: pair.preimage, resource });
      assert.equal(r.valid, false);
      assert.equal(r.caveatsValid, false);
      assert.equal(r.invalidCaveat, true);
    }
  });

  it("rejects a token with a repeated expiry caveat", async () => {
    const pair = makePaymentPair();
    const macaroon = signRawMacaroon(pair.paymentHash, [
      expiryCaveat(nowSec() - 10),
      expiryCaveat(nowSec() + 600),
    ]);
    const r = await verify({ macaroon, preimage: pair.preimage });
    assert.equal(r.valid, false);
    assert.equal(r.caveatsValid, false);
    assert.equal(r.invalidCaveat, true);
  });

  it("verify schema rejects an empty resource", () => {
    const schema = mod.l402Tools.l402_payment_verify.inputSchema;
    assert.equal(schema.safeParse({ token: "m:p", resource: "" }).success, false);
    assert.equal(schema.safeParse({ token: "m:p", resource: "/a" }).success, true);
  });
});

describe("checkCaveats", () => {
  let checkCaveats: L402Module["checkCaveats"];

  before(async () => {
    ({ checkCaveats } = await import("../src/tools/l402.js"));
  });

  const now = 1_700_000_000;

  it("passes a scoped, matching, unexpired token", () => {
    const r = checkCaveats({ expiresAt: now + 1, resource: "/a", checkResource: "/a", nowSeconds: now });
    assert.deepEqual(r, {
      expired: false,
      missingExpiry: false,
      resourceMismatch: false,
      invalidCaveat: false,
      caveatsValid: true,
    });
  });

  it("fails when the expiry caveat is missing", () => {
    const r = checkCaveats({ expiresAt: null, resource: null, nowSeconds: now });
    assert.equal(r.missingExpiry, true);
    assert.equal(r.expired, false);
    assert.equal(r.caveatsValid, false);
  });

  it("fails when the token resource and the requested resource differ in presence", () => {
    assert.equal(
      checkCaveats({ expiresAt: now + 1, resource: null, checkResource: "/a", nowSeconds: now }).resourceMismatch,
      true,
    );
    assert.equal(
      checkCaveats({ expiresAt: now + 1, resource: "/a", checkResource: null, nowSeconds: now }).resourceMismatch,
      true,
    );
    assert.equal(
      checkCaveats({ expiresAt: now + 1, resource: "/a", nowSeconds: now }).resourceMismatch,
      true,
    );
    assert.equal(
      checkCaveats({ expiresAt: now + 1, resource: null, nowSeconds: now }).caveatsValid,
      true,
    );
  });

  it("fails on an invalid caveat even when the rest passes", () => {
    const r = checkCaveats({ expiresAt: now + 1, resource: null, invalidCaveat: true, nowSeconds: now });
    assert.equal(r.invalidCaveat, true);
    assert.equal(r.caveatsValid, false);
  });

  it("treats the expiry second itself as still valid", () => {
    assert.equal(checkCaveats({ expiresAt: now, resource: null, nowSeconds: now }).caveatsValid, true);
    assert.equal(checkCaveats({ expiresAt: now - 1, resource: null, nowSeconds: now }).expired, true);
  });
});

describe("l402_challenge_create default expiry", () => {
  let mod: L402Module;
  let origEnv: string | undefined;

  before(async () => {
    origEnv = process.env.BLINK_L402_ROOT_KEY;
    process.env.BLINK_L402_ROOT_KEY = TEST_ROOT_KEY;
    mod = await import("../src/tools/l402.js");
  });

  after(() => {
    if (origEnv !== undefined) process.env.BLINK_L402_ROOT_KEY = origEnv;
    else delete process.env.BLINK_L402_ROOT_KEY;
  });

  function mockClient(paymentHash: string, calls: Array<Record<string, unknown>>) {
    return {
      getWallets: async () => ({
        me: { defaultAccount: { wallets: [{ id: "w1", walletCurrency: "BTC" }] } },
      }),
      createLnInvoice: async (input: Record<string, unknown>) => {
        calls.push(input);
        return {
          lnInvoiceCreate: {
            invoice: { paymentRequest: "lnbc10n1fake", paymentHash, satoshis: 1 },
            errors: [],
          },
        };
      },
    } as unknown as Parameters<L402Module["handleL402Tool"]>[0];
  }

  it("applies a 3600 s TTL and a 60 minute invoice when expiry_seconds is omitted", async () => {
    const pair = makePaymentPair();
    const calls: Array<Record<string, unknown>> = [];
    const before = nowSec();
    const result = (await mod.handleL402Tool(
      mockClient(pair.paymentHash, calls),
      "l402_challenge_create",
      { amount_sats: 1 },
    )) as Record<string, unknown>;
    const after = nowSec();

    assert.equal(mod.L402_DEFAULT_EXPIRY_SECONDS, 3600);
    assert.equal(result.success, true);
    const expiresAt = result.expiresAt as number;
    assert.ok(expiresAt >= before + 3600 && expiresAt <= after + 3600);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].expiresIn, 60);

    // The macaroon carries the expiry caveat and verifies as an unscoped token.
    const r = (await mod.handleL402Tool(
      {} as Parameters<L402Module["handleL402Tool"]>[0],
      "l402_payment_verify",
      { macaroon: result.macaroon, preimage: pair.preimage },
    )) as Record<string, unknown>;
    assert.equal(r.valid, true);
    assert.equal(r.expiresAt, expiresAt);
  });

  it("rounds an explicit expiry_seconds up to whole invoice minutes, capped at 24 h", async () => {
    for (const [expiry_seconds, expiresIn] of [
      [90, 2],
      [60, 1],
      [1, 1],
      [7200, 120],
      [86400, 1440],
      [86401, 1440],
      [7 * 86400, 1440],
    ]) {
      const pair = makePaymentPair();
      const calls: Array<Record<string, unknown>> = [];
      const before = nowSec();
      const result = (await mod.handleL402Tool(
        mockClient(pair.paymentHash, calls),
        "l402_challenge_create",
        { amount_sats: 1, expiry_seconds, resource: "/a" },
      )) as Record<string, unknown>;
      assert.equal(calls[0].expiresIn, expiresIn);
      assert.ok((result.expiresAt as number) >= before + expiry_seconds);
      assert.ok((result.expiresAt as number) <= nowSec() + expiry_seconds);
    }
  });

  it("mint schema rejects an empty resource", () => {
    const schema = mod.l402Tools.l402_challenge_create.inputSchema;
    assert.equal(schema.safeParse({ amount_sats: 1, resource: "" }).success, false);
    assert.equal(schema.safeParse({ amount_sats: 1, resource: "/a" }).success, true);
    assert.equal(schema.safeParse({ amount_sats: 1 }).success, true);
  });
});
