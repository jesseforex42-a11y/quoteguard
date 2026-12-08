import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_POLICY,
  evaluateSwapPolicy,
  screenWatchlist,
} from "../src/guardrailEngine.mjs";
import { sanitizePoolRecord, sanitizeText, hasSpoofingChars } from "../src/sanitize.mjs";

function makePool(overrides = {}) {
  return sanitizePoolRecord({
    poolAddress: "5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9",
    name: "BONK / SOL",
    dexName: "Raydium",
    baseMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    baseSymbol: "BONK",
    baseName: "Bonk",
    baseDecimals: 5,
    poolPriceUsd: 0.00002,
    reserveUsd: 1_200_000,
    volume24hUsd: 450_000,
    buys24h: 1200,
    sells24h: 980,
    ...overrides,
  });
}

function makeMintAudit(overrides = {}) {
  return {
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    found: true,
    mintAuthorityOption: 0,
    mintAuthorityActive: false,
    mintAuthority: null,
    freezeAuthorityOption: 0,
    freezeAuthorityActive: false,
    freezeAuthority: null,
    decimals: 5,
    slot: 478964650,
    dataSource: "live",
    ...overrides,
  };
}

test("Scenario 1: Clean swap passes all 5 rules with ALLOW verdict", () => {
  const res = evaluateSwapPolicy({
    pool: makePool(),
    mintAudit: makeMintAudit(),
    cgTokenPriceUsd: 0.0000201,
    side: "BUY",
    amountUsd: 500,
    simulatedQuoteBpsOffset: 0,
  });
  assert.equal(res.verdict, "ALLOW");
  assert.deepEqual(res.reasonCodes, []);
  assert.equal(res.swap.quoteDivergencePct, 0);
  assert.ok(res.swap.priceImpactPct < 0.1);
});

test("Scenario 2: +6% MEV sandwich quote triggers BLOCK QUOTE_DIVERGENCE_EXCEEDED", () => {
  const res = evaluateSwapPolicy({
    pool: makePool(),
    mintAudit: makeMintAudit(),
    side: "BUY",
    amountUsd: 500,
    simulatedQuoteBpsOffset: 600,
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.reasonCodes.includes("QUOTE_DIVERGENCE_EXCEEDED"));
  assert.ok(res.swap.quoteDivergencePct > 5.9);
});

test("Scenario 3: -6% negative quote divergence triggers BLOCK QUOTE_DIVERGENCE_EXCEEDED", () => {
  const res = evaluateSwapPolicy({
    pool: makePool({ poolPriceUsd: 100 }),
    mintAudit: makeMintAudit(),
    side: "SELL",
    amountUsd: 500,
    quotedPriceUsd: 94,
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.reasonCodes.includes("QUOTE_DIVERGENCE_EXCEEDED"));
  assert.equal(res.swap.quoteDivergencePct, 6);
});

test("Scenario 4: $50k swap into $100k pool triggers BLOCK AMM_SLIPPAGE_EXCEEDED", () => {
  const res = evaluateSwapPolicy({
    pool: makePool({ reserveUsd: 100_000 }),
    mintAudit: makeMintAudit(),
    side: "BUY",
    amountUsd: 50_000,
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.reasonCodes.includes("AMM_SLIPPAGE_EXCEEDED"));
  assert.equal(res.swap.priceImpactPct, 50);
});

test("Scenario 5: Thin pool TVL below $50k triggers BLOCK POOL_TVL_BELOW_POLICY", () => {
  const res = evaluateSwapPolicy({
    pool: makePool({ reserveUsd: 12_000 }),
    mintAudit: makeMintAudit(),
    side: "BUY",
    amountUsd: 50,
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.reasonCodes.includes("POOL_TVL_BELOW_POLICY"));
});

test("Scenario 6: Honeypot pool with 24 buys and 0 sells triggers BLOCK HONEYPOT_ZERO_SELLS", () => {
  const res = evaluateSwapPolicy({
    pool: makePool({ buys24h: 24, sells24h: 0 }),
    mintAudit: makeMintAudit(),
    side: "BUY",
    amountUsd: 500,
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.reasonCodes.includes("HONEYPOT_ZERO_SELLS"));
});

test("Scenario 7: Non-stable token with sells24h < minSells24h triggers BLOCK; stablecoin is exempt unless 0 sells with >=5 buys", () => {
  const nonStable = evaluateSwapPolicy({
    pool: makePool({ baseSymbol: "MEME", buys24h: 12, sells24h: 2 }),
    mintAudit: makeMintAudit(),
    amountUsd: 500,
  });
  assert.equal(nonStable.verdict, "BLOCK");
  assert.ok(nonStable.reasonCodes.includes("HONEYPOT_ZERO_SELLS"));

  const stableLow = evaluateSwapPolicy({
    pool: makePool({ baseSymbol: "USDC", buys24h: 3, sells24h: 2 }),
    mintAudit: makeMintAudit(),
    amountUsd: 500,
  });
  assert.equal(stableLow.verdict, "ALLOW");

  const stableZeroSellTrap = evaluateSwapPolicy({
    pool: makePool({ baseSymbol: "USDC", buys24h: 10, sells24h: 0 }),
    mintAudit: makeMintAudit(),
    amountUsd: 500,
  });
  assert.equal(stableZeroSellTrap.verdict, "BLOCK");
  assert.ok(stableZeroSellTrap.reasonCodes.includes("HONEYPOT_ZERO_SELLS"));
});

test("Scenario 8: Active Mint Authority under strict policy triggers BLOCK ACTIVE_MINT_AUTHORITY", () => {
  const res = evaluateSwapPolicy({
    pool: makePool(),
    mintAudit: makeMintAudit({
      mintAuthorityOption: 1,
      mintAuthorityActive: true,
      mintAuthority: "2wmVCSfPxGPjrnMMn7rchp4uaeoTqN39mXFC2zhPdri9",
    }),
    amountUsd: 500,
    policy: { requireMintRevoked: true },
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.reasonCodes.includes("ACTIVE_MINT_AUTHORITY"));
});

test("Scenario 9: Active Mint Authority under relaxed policy triggers WARN ACTIVE_MINT_AUTHORITY", () => {
  const res = evaluateSwapPolicy({
    pool: makePool(),
    mintAudit: makeMintAudit({
      mintAuthorityOption: 1,
      mintAuthorityActive: true,
      mintAuthority: "2wmVCSfPxGPjrnMMn7rchp4uaeoTqN39mXFC2zhPdri9",
    }),
    amountUsd: 500,
    policy: { requireMintRevoked: false },
  });
  assert.equal(res.verdict, "WARN");
  assert.ok(res.reasonCodes.includes("ACTIVE_MINT_AUTHORITY"));
});

test("Scenario 10: Active Freeze Authority respects requireFreezeRevoked (BLOCK vs WARN)", () => {
  const relaxed = evaluateSwapPolicy({
    pool: makePool(),
    mintAudit: makeMintAudit({
      freezeAuthorityOption: 1,
      freezeAuthorityActive: true,
      freezeAuthority: "3sNse73N4R566B36yL16b1f8T9t6n3K5z8A9D1E2F3G4",
    }),
    amountUsd: 500,
    policy: { requireFreezeRevoked: false },
  });
  assert.equal(relaxed.verdict, "WARN");
  assert.ok(relaxed.reasonCodes.includes("ACTIVE_FREEZE_AUTHORITY"));

  const strict = evaluateSwapPolicy({
    pool: makePool(),
    mintAudit: makeMintAudit({
      freezeAuthorityOption: 1,
      freezeAuthorityActive: true,
    }),
    amountUsd: 500,
    policy: { requireFreezeRevoked: true },
  });
  assert.equal(strict.verdict, "BLOCK");
  assert.ok(strict.reasonCodes.includes("ACTIVE_FREEZE_AUTHORITY"));
});

test("BiDi/RTL spoofed token metadata is sanitized and flagged", () => {
  const spoofedName = "USD\u202EC\u200B / SOL\u2066";
  assert.equal(hasSpoofingChars(spoofedName), true);
  assert.equal(sanitizeText("BONK\u202E\u200B"), "BONK");

  const pool = makePool({
    name: spoofedName,
    baseSymbol: "U\u202ESDC",
    baseName: "Fake\u200B USDC\u0007",
  });
  assert.equal(pool.metadataSanitized, true);
  assert.equal(hasSpoofingChars(pool.name), false);
  assert.equal(hasSpoofingChars(pool.baseSymbol), false);
  assert.equal(hasSpoofingChars(pool.baseName), false);
});

test("Grounded citation audit: every figure in dueDiligenceMemo matches evidence[] with inline [src:...]", () => {
  const res = evaluateSwapPolicy({
    pool: makePool({ poolPriceUsd: 0.000025, reserveUsd: 2_500_000, volume24hUsd: 900_000 }),
    mintAudit: makeMintAudit({ slot: 478964650 }),
    cgTokenPriceUsd: 0.0000251,
    side: "BUY",
    amountUsd: 1000,
    simulatedQuoteBpsOffset: 150,
  });

  assert.ok(res.evidence.length >= 11);
  for (const ev of res.evidence) {
    assert.ok(ev.citationTag.startsWith("[src:"), `Missing citationTag for ${ev.claim}`);
    assert.ok(
      res.dueDiligenceMemo.includes(ev.formattedValue),
      `Memo missing evidence value ${ev.formattedValue} for ${ev.claim}`
    );
    assert.ok(
      res.dueDiligenceMemo.includes(ev.citationTag),
      `Memo missing citation tag ${ev.citationTag} for ${ev.claim}`
    );
  }
});

test("Deterministic SHA-256 decisionDigest is reproducible and sensitive to trade inputs", () => {
  const a = evaluateSwapPolicy({
    pool: makePool(),
    mintAudit: makeMintAudit(),
    amountUsd: 500,
    simulatedQuoteBpsOffset: 0,
    timestampUtc: "2026-12-08T10:00:00.000Z",
  });
  const b = evaluateSwapPolicy({
    pool: makePool(),
    mintAudit: makeMintAudit(),
    amountUsd: 500,
    simulatedQuoteBpsOffset: 0,
    timestampUtc: "2026-12-08T10:05:00.000Z",
  });
  const c = evaluateSwapPolicy({
    pool: makePool(),
    mintAudit: makeMintAudit(),
    amountUsd: 501,
    simulatedQuoteBpsOffset: 0,
    timestampUtc: "2026-12-08T10:00:00.000Z",
  });

  assert.match(a.decisionDigest, /^[0-9a-f]{64}$/);
  assert.equal(a.decisionDigest, b.decisionDigest);
  assert.notEqual(a.decisionDigest, c.decisionDigest);
});

test("Autonomous screenWatchlist classifies ALLOW, WARN, BLOCK pools and computes aggregate rates", () => {
  const pools = [
    makePool({ poolAddress: "pool1", baseMint: "mint1", baseSymbol: "GOOD", reserveUsd: 2_000_000, buys24h: 100, sells24h: 90 }),
    makePool({ poolAddress: "pool2", baseMint: "mint2", baseSymbol: "FREEZABLE", reserveUsd: 1_500_000, buys24h: 80, sells24h: 70 }),
    makePool({ poolAddress: "pool3", baseMint: "mint3", baseSymbol: "TRAP", reserveUsd: 10_000, buys24h: 30, sells24h: 0 }),
  ];
  const audits = {
    mint1: makeMintAudit({ mint: "mint1" }),
    mint2: makeMintAudit({ mint: "mint2", freezeAuthorityOption: 1, freezeAuthorityActive: true }),
    mint3: makeMintAudit({ mint: "mint3", mintAuthorityOption: 1, mintAuthorityActive: true }),
  };

  const screened = screenWatchlist(pools, audits, DEFAULT_POLICY, { amountUsd: 1000 });
  assert.equal(screened.summary.totalPools, 3);
  assert.equal(screened.summary.allowCount, 1);
  assert.equal(screened.summary.warnCount, 1);
  assert.equal(screened.summary.blockCount, 1);
  assert.equal(screened.results[0].verdict, "ALLOW");
  assert.equal(screened.results[1].verdict, "WARN");
  assert.equal(screened.results[2].verdict, "BLOCK");
  assert.ok(screened.summary.ruleTriggerCounts.HONEYPOT_ZERO_SELLS === 1);
  assert.ok(screened.summary.ruleTriggerCounts.POOL_TVL_BELOW_POLICY === 1);
  assert.ok(screened.summary.ruleTriggerCounts.ACTIVE_MINT_AUTHORITY === 1);
});

test("Scenario 11: Cross-source sanity check blocks when DEX pool price severely diverges from CoinGecko Spot", () => {
  const res = evaluateSwapPolicy({
    pool: makePool({ baseSymbol: "USDC", poolPriceUsd: 282.82 }),
    mintAudit: makeMintAudit({ mintAuthorityOption: 0, mintAuthorityActive: false }),
    cgTokenPriceUsd: 0.9998,
    amountUsd: 500,
    simulatedQuoteBpsOffset: 0,
  });
  assert.equal(res.verdict, "BLOCK");
  assert.ok(res.reasonCodes.includes("POOL_VS_SPOT_DIVERGENCE"));
});

test("Scenario 12: Quote-side token resolution re-orients USDC pools to USDC (~$1) instead of base token", async () => {
  const { CoinGeckoClient } = await import("../src/coingecko.mjs");
  const usdcMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const client = new CoinGeckoClient({
    fetchImpl: async (url) => {
      if (url.includes("/tokens/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              {
                id: "solana_pool_xmr_usdc",
                attributes: {
                  address: "pool_xmr_usdc",
                  name: "MONERO / USDC",
                  base_token_price_usd: "282.82",
                  quote_token_price_usd: "0.9999",
                  reserve_in_usd: "5000000",
                  volume_usd: { h24: "1200000" },
                  transactions: { h24: { buys: 500, sells: 480 } },
                },
                relationships: {
                  base_token: { data: { id: "solana_HmQttuFakeXmr" } },
                  quote_token: { data: { id: `solana_${usdcMint}` } },
                  dex: { data: { id: "orca" } },
                },
              },
            ],
            included: [
              { id: "solana_HmQttuFakeXmr", attributes: { address: "HmQttuFakeXmr", symbol: "MONERO", name: "Monero" } },
              { id: `solana_${usdcMint}`, attributes: { address: usdcMint, symbol: "USDC", name: "USD Coin" } },
              { id: "orca", attributes: { name: "Orca" } },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ [usdcMint]: { usd: 0.9998 } }),
      };
    },
  });
  const resolved = await client.resolveToken("USDC");
  assert.equal(resolved.symbol, "USDC");
  assert.equal(resolved.name, "USD Coin");
  assert.equal(resolved.bestPool.baseMint, usdcMint);
  assert.equal(resolved.bestPool.baseSymbol, "USDC");
  assert.ok(Math.abs(resolved.bestPool.poolPriceUsd - 0.9999) < 0.001);
});
