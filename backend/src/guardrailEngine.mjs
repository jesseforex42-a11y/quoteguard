import crypto from "node:crypto";
import { sanitizeText } from "./sanitize.mjs";

export const DEFAULT_POLICY = Object.freeze({
  maxQuoteDivergencePct: 2.5,
  maxPriceImpactPct: 2.0,
  minPoolTvlUsd: 50_000,
  requireMintRevoked: true,
  requireFreezeRevoked: false,
  minSells24h: 5,
});

const STABLE_SYMBOLS = new Set(["USDC", "USDT", "PYUSD", "DAI", "USDS", "FDUSD"]);

function roundTo(val, digits = 6) {
  if (!Number.isFinite(val)) return 0;
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

function fmtUsd(val) {
  if (!Number.isFinite(val)) return "$0.00";
  if (Math.abs(val) > 0 && Math.abs(val) < 0.01) {
    return `$${val.toPrecision(4)}`;
  }
  return `$${val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(val) {
  if (!Number.isFinite(val)) return "0.00%";
  return `${val.toFixed(2)}%`;
}

export function normalizePolicy(policy = {}) {
  const merged = { ...DEFAULT_POLICY, ...(policy || {}) };
  return {
    maxQuoteDivergencePct: Number(merged.maxQuoteDivergencePct) >= 0 ? Number(merged.maxQuoteDivergencePct) : DEFAULT_POLICY.maxQuoteDivergencePct,
    maxPriceImpactPct: Number(merged.maxPriceImpactPct) >= 0 ? Number(merged.maxPriceImpactPct) : DEFAULT_POLICY.maxPriceImpactPct,
    minPoolTvlUsd: Number(merged.minPoolTvlUsd) >= 0 ? Number(merged.minPoolTvlUsd) : DEFAULT_POLICY.minPoolTvlUsd,
    requireMintRevoked: Boolean(merged.requireMintRevoked),
    requireFreezeRevoked: Boolean(merged.requireFreezeRevoked),
    minSells24h: Number(merged.minSells24h) >= 0 ? Number(merged.minSells24h) : DEFAULT_POLICY.minSells24h,
  };
}

/**
 * Pure deterministic evaluator: checks 5 Hard Policy Rules, builds 100% grounded
 * `evidence[]` trace, computes SHA-256 `decisionDigest`, and renders inline-cited `dueDiligenceMemo`.
 */
export function evaluateSwapPolicy({
  pool,
  mintAudit = null,
  cgTokenPriceUsd = null,
  poolEndpoint = "coingecko:onchain/solana/pools",
  simpleEndpoint = "coingecko:simple/token_price/solana",
  side = "BUY",
  amountUsd = 500,
  quotedPriceUsd = null,
  simulatedQuoteBpsOffset = 0,
  policy = {},
  timestampUtc = new Date().toISOString(),
}) {
  const effectivePolicy = normalizePolicy(policy);
  const cleanSide = String(side || "BUY").toUpperCase() === "SELL" ? "SELL" : "BUY";
  const tradeAmountUsd = Number(amountUsd);
  if (!Number.isFinite(tradeAmountUsd) || tradeAmountUsd <= 0) {
    throw new Error("amountUsd must be a positive finite number");
  }

  const symbol = sanitizeText(pool?.baseSymbol || "TOKEN", "TOKEN");
  const tokenName = sanitizeText(pool?.baseName || symbol, symbol);
  const tokenMint = pool?.baseMint || "";
  const poolAddress = pool?.poolAddress || "";
  const dexName = sanitizeText(pool?.dexName || "Solana DEX", "Solana DEX");

  const refPriceUsd = Number(pool?.poolPriceUsd ?? 0);
  if (!Number.isFinite(refPriceUsd) || refPriceUsd <= 0) {
    throw new Error(`Pool reference price unavailable for ${symbol}`);
  }

  const bpsOffset = Number(simulatedQuoteBpsOffset) || 0;
  const effectiveQuotedPriceUsd =
    quotedPriceUsd !== null &&
    quotedPriceUsd !== undefined &&
    Number.isFinite(Number(quotedPriceUsd)) &&
    Number(quotedPriceUsd) > 0
      ? Number(quotedPriceUsd)
      : refPriceUsd * (1 + bpsOffset / 10_000);

  const quoteDivergencePct =
    (Math.abs(effectiveQuotedPriceUsd - refPriceUsd) / refPriceUsd) * 100;

  const hasSimplePrice =
    cgTokenPriceUsd !== null &&
    cgTokenPriceUsd !== undefined &&
    Number.isFinite(Number(cgTokenPriceUsd)) &&
    Number(cgTokenPriceUsd) > 0;
  const simplePriceNum = hasSimplePrice ? Number(cgTokenPriceUsd) : null;
  const cgSimpleDivergencePct = hasSimplePrice
    ? (Math.abs(effectiveQuotedPriceUsd - simplePriceNum) / simplePriceNum) * 100
    : null;

  const poolTvlUsd = Number(pool?.reserveUsd ?? 0);
  const halfTvl = poolTvlUsd > 0 ? poolTvlUsd / 2 : 0;
  const priceImpactPct =
    halfTvl > 0 ? (tradeAmountUsd / (halfTvl + tradeAmountUsd)) * 100 : 100;
  const estimatedSlippageCostUsd = tradeAmountUsd * (priceImpactPct / 100);

  const buys24h = Number(pool?.buys24h ?? 0);
  const sells24h = Number(pool?.sells24h ?? 0);
  const volume24hUsd = Number(pool?.volume24hUsd ?? 0);

  const mintOption = mintAudit?.mintAuthorityOption ?? null;
  const freezeOption = mintAudit?.freezeAuthorityOption ?? null;
  const mintActive = mintAudit?.mintAuthorityActive ?? null;
  const freezeActive = mintAudit?.freezeAuthorityActive ?? null;
  const solSlot = mintAudit?.slot ?? null;
  const solCitation = solSlot ? `[src:SOL:slot-${solSlot}]` : "[src:SOL:mainnet-rpc]";
  const solEndpointOrSlot = solSlot ? `slot-${solSlot}` : "mainnet-beta-rpc";

  const reasonCodes = [];
  const ruleEvaluations = [];
  let hasBlock = false;
  let hasWarn = false;

  // Rule 1: Quote Divergence vs CoinGecko On-Chain Pool Reference
  const rule1Fail = quoteDivergencePct > effectivePolicy.maxQuoteDivergencePct;
  if (rule1Fail) {
    reasonCodes.push("QUOTE_DIVERGENCE_EXCEEDED");
    hasBlock = true;
  }
  ruleEvaluations.push({
    ruleId: "QUOTE_DIVERGENCE_EXCEEDED",
    passed: !rule1Fail,
    severity: rule1Fail ? "BLOCK" : "PASS",
    observed: roundTo(quoteDivergencePct, 4),
    threshold: effectivePolicy.maxQuoteDivergencePct,
    detail: `Quote divergence ${fmtPct(quoteDivergencePct)} vs policy max ${fmtPct(effectivePolicy.maxQuoteDivergencePct)}`,
  });

  // Cross-Source Sanity Check: On-Chain Pool Ref vs CoinGecko Simple Spot Price
  if (hasSimplePrice) {
    const poolVsSpotPct = (Math.abs(refPriceUsd - simplePriceNum) / simplePriceNum) * 100;
    const crossSourceMax = Math.max(effectivePolicy.maxQuoteDivergencePct * 2, 10);
    if (poolVsSpotPct > crossSourceMax) {
      reasonCodes.push("POOL_VS_SPOT_DIVERGENCE");
      hasBlock = true;
      ruleEvaluations.push({
        ruleId: "POOL_VS_SPOT_DIVERGENCE",
        passed: false,
        severity: "BLOCK",
        observed: roundTo(poolVsSpotPct, 4),
        threshold: crossSourceMax,
        detail: `DEX pool price ($${roundTo(refPriceUsd, 6)}) diverges ${fmtPct(poolVsSpotPct)} from CoinGecko spot ($${roundTo(simplePriceNum, 6)})`,
      });
    }
  }

  // Rule 2: Constant-Product AMM Slippage / Price Impact
  const rule2Fail = priceImpactPct > effectivePolicy.maxPriceImpactPct;
  if (rule2Fail) {
    reasonCodes.push("AMM_SLIPPAGE_EXCEEDED");
    hasBlock = true;
  }
  ruleEvaluations.push({
    ruleId: "AMM_SLIPPAGE_EXCEEDED",
    passed: !rule2Fail,
    severity: rule2Fail ? "BLOCK" : "PASS",
    observed: roundTo(priceImpactPct, 4),
    threshold: effectivePolicy.maxPriceImpactPct,
    detail: `Constant-product AMM price impact ${fmtPct(priceImpactPct)} vs policy max ${fmtPct(effectivePolicy.maxPriceImpactPct)}`,
  });

  // Rule 3: Minimum Pool TVL
  const rule3Fail = poolTvlUsd < effectivePolicy.minPoolTvlUsd;
  if (rule3Fail) {
    reasonCodes.push("POOL_TVL_BELOW_POLICY");
    hasBlock = true;
  }
  ruleEvaluations.push({
    ruleId: "POOL_TVL_BELOW_POLICY",
    passed: !rule3Fail,
    severity: rule3Fail ? "BLOCK" : "PASS",
    observed: roundTo(poolTvlUsd, 2),
    threshold: effectivePolicy.minPoolTvlUsd,
    detail: `Pool TVL ${fmtUsd(poolTvlUsd)} vs policy min ${fmtUsd(effectivePolicy.minPoolTvlUsd)}`,
  });

  // Rule 4: Honeypot / Zero-Sells Detection
  const isStable = STABLE_SYMBOLS.has(symbol.toUpperCase());
  const zeroSellTrap = buys24h >= 5 && sells24h === 0;
  const lowSellTrap = !isStable && sells24h < effectivePolicy.minSells24h;
  const rule4Fail = zeroSellTrap || lowSellTrap;
  if (rule4Fail) {
    reasonCodes.push("HONEYPOT_ZERO_SELLS");
    hasBlock = true;
  }
  ruleEvaluations.push({
    ruleId: "HONEYPOT_ZERO_SELLS",
    passed: !rule4Fail,
    severity: rule4Fail ? "BLOCK" : "PASS",
    observed: sells24h,
    threshold: effectivePolicy.minSells24h,
    detail: `24h sells=${sells24h}, buys=${buys24h} (minSells24h=${effectivePolicy.minSells24h}, stableExempt=${isStable})`,
  });

  // Rule 5: Solana Mainnet SPL Mint & Freeze Authority
  if (mintActive === true) {
    reasonCodes.push("ACTIVE_MINT_AUTHORITY");
    if (effectivePolicy.requireMintRevoked) {
      hasBlock = true;
    } else {
      hasWarn = true;
    }
  }
  if (freezeActive === true) {
    reasonCodes.push("ACTIVE_FREEZE_AUTHORITY");
    if (effectivePolicy.requireFreezeRevoked) {
      hasBlock = true;
    } else {
      hasWarn = true;
    }
  }
  if (mintActive === null) {
    reasonCodes.push("MINT_AUTHORITY_UNVERIFIED");
    hasWarn = true;
  }

  ruleEvaluations.push({
    ruleId: "ACTIVE_MINT_AUTHORITY",
    passed: mintActive === false,
    severity:
      mintActive === true
        ? effectivePolicy.requireMintRevoked
          ? "BLOCK"
          : "WARN"
        : mintActive === null
          ? "WARN"
          : "PASS",
    observed: mintOption,
    threshold: 0,
    detail: `SPL mintAuthorityOption=${mintOption ?? "unverified"} (requireMintRevoked=${effectivePolicy.requireMintRevoked})`,
  });

  ruleEvaluations.push({
    ruleId: "ACTIVE_FREEZE_AUTHORITY",
    passed: freezeActive === false,
    severity:
      freezeActive === true
        ? effectivePolicy.requireFreezeRevoked
          ? "BLOCK"
          : "WARN"
        : freezeActive === null
          ? "WARN"
          : "PASS",
    observed: freezeOption,
    threshold: 0,
    detail: `SPL freezeAuthorityOption=${freezeOption ?? "unverified"} (requireFreezeRevoked=${effectivePolicy.requireFreezeRevoked})`,
  });

  const verdict = hasBlock ? "BLOCK" : hasWarn ? "WARN" : "ALLOW";

  const canonicalPayload = {
    tokenMint,
    symbol,
    poolAddress,
    side: cleanSide,
    amountUsd: roundTo(tradeAmountUsd, 2),
    quotedPriceUsd: roundTo(effectiveQuotedPriceUsd, 10),
    refPriceUsd: roundTo(refPriceUsd, 10),
    quoteDivergencePct: roundTo(quoteDivergencePct, 4),
    priceImpactPct: roundTo(priceImpactPct, 4),
    poolTvlUsd: roundTo(poolTvlUsd, 2),
    buys24h,
    sells24h,
    mintAuthorityOption: mintOption,
    freezeAuthorityOption: freezeOption,
    verdict,
    reasonCodes,
    policy: effectivePolicy,
  };
  const decisionDigest = crypto
    .createHash("sha256")
    .update(JSON.stringify(canonicalPayload))
    .digest("hex");
  const decisionId = `qg_${decisionDigest.slice(0, 16)}`;

  const evidence = [
    {
      claim: "poolPriceUsd",
      value: refPriceUsd,
      formattedValue: fmtUsd(refPriceUsd),
      sourceType: "coingecko_onchain",
      endpointOrSlot: poolEndpoint,
      citationTag: "[src:CG:onchain-pool]",
      timestampUtc,
    },
    {
      claim: "poolTvlUsd",
      value: roundTo(poolTvlUsd, 2),
      formattedValue: fmtUsd(poolTvlUsd),
      sourceType: "coingecko_onchain",
      endpointOrSlot: poolEndpoint,
      citationTag: "[src:CG:onchain-pool]",
      timestampUtc,
    },
    {
      claim: "volume24hUsd",
      value: roundTo(volume24hUsd, 2),
      formattedValue: fmtUsd(volume24hUsd),
      sourceType: "coingecko_onchain",
      endpointOrSlot: poolEndpoint,
      citationTag: "[src:CG:onchain-pool]",
      timestampUtc,
    },
    {
      claim: "buys24h",
      value: buys24h,
      formattedValue: String(buys24h),
      sourceType: "coingecko_onchain",
      endpointOrSlot: poolEndpoint,
      citationTag: "[src:CG:onchain-pool]",
      timestampUtc,
    },
    {
      claim: "sells24h",
      value: sells24h,
      formattedValue: String(sells24h),
      sourceType: "coingecko_onchain",
      endpointOrSlot: poolEndpoint,
      citationTag: "[src:CG:onchain-pool]",
      timestampUtc,
    },
    ...(hasSimplePrice
      ? [
          {
            claim: "cgTokenPriceUsd",
            value: simplePriceNum,
            formattedValue: fmtUsd(simplePriceNum),
            sourceType: "coingecko_simple",
            endpointOrSlot: simpleEndpoint,
            citationTag: "[src:CG:simple-price]",
            timestampUtc,
          },
        ]
      : []),
    {
      claim: "quotedPriceUsd",
      value: roundTo(effectiveQuotedPriceUsd, 10),
      formattedValue: fmtUsd(effectiveQuotedPriceUsd),
      sourceType: "deterministic_amm_math",
      endpointOrSlot: quotedPriceUsd ? "caller-supplied-quote" : `simulated-offset-${bpsOffset}bps`,
      citationTag: "[src:AMM:cp-formula]",
      timestampUtc,
    },
    {
      claim: "quoteDivergencePct",
      value: roundTo(quoteDivergencePct, 4),
      formattedValue: fmtPct(quoteDivergencePct),
      sourceType: "deterministic_amm_math",
      endpointOrSlot: "abs(quoted-ref)/ref*100",
      citationTag: "[src:AMM:cp-formula]",
      timestampUtc,
    },
    {
      claim: "priceImpactPct",
      value: roundTo(priceImpactPct, 4),
      formattedValue: fmtPct(priceImpactPct),
      sourceType: "deterministic_amm_math",
      endpointOrSlot: "amountUsd/(tvl/2+amountUsd)*100",
      citationTag: "[src:AMM:cp-formula]",
      timestampUtc,
    },
    {
      claim: "estimatedSlippageCostUsd",
      value: roundTo(estimatedSlippageCostUsd, 4),
      formattedValue: fmtUsd(estimatedSlippageCostUsd),
      sourceType: "deterministic_amm_math",
      endpointOrSlot: "amountUsd*priceImpactPct",
      citationTag: "[src:AMM:cp-formula]",
      timestampUtc,
    },
    {
      claim: "mintAuthorityOption",
      value: mintOption,
      formattedValue: mintOption === null ? "unverified" : String(mintOption),
      sourceType: "solana_mainnet_rpc",
      endpointOrSlot: solEndpointOrSlot,
      citationTag: solCitation,
      timestampUtc,
    },
    {
      claim: "freezeAuthorityOption",
      value: freezeOption,
      formattedValue: freezeOption === null ? "unverified" : String(freezeOption),
      sourceType: "solana_mainnet_rpc",
      endpointOrSlot: solEndpointOrSlot,
      citationTag: solCitation,
      timestampUtc,
    },
  ];

  const evMap = Object.fromEntries(evidence.map((e) => [e.claim, e]));
  const memoLines = [
    `## QuoteGuard Pre-Flight Due-Diligence Memo — ${symbol} (${tokenName})`,
    `- **Decision Verdict:** \`${verdict}\` | **Decision ID:** \`${decisionId}\` | **SHA-256:** \`${decisionDigest}\``,
    `- **Proposed Agent Action:** ${cleanSide} ${fmtUsd(tradeAmountUsd)} on ${dexName} (pool \`${poolAddress}\`)`,
    `- **CoinGecko On-Chain Pool Price:** ${evMap.poolPriceUsd.formattedValue} ${evMap.poolPriceUsd.citationTag}`,
    ...(evMap.cgTokenPriceUsd
      ? [
          `- **CoinGecko Simple Token Price:** ${evMap.cgTokenPriceUsd.formattedValue} ${evMap.cgTokenPriceUsd.citationTag}`,
        ]
      : []),
    `- **Evaluated Quote vs Reference:** ${evMap.quotedPriceUsd.formattedValue} ${evMap.quotedPriceUsd.citationTag} -> Divergence **${evMap.quoteDivergencePct.formattedValue}** ${evMap.quoteDivergencePct.citationTag}`,
    `- **Pool Liquidity & 24h Activity:** TVL **${evMap.poolTvlUsd.formattedValue}** ${evMap.poolTvlUsd.citationTag}, 24h Volume **${evMap.volume24hUsd.formattedValue}** ${evMap.volume24hUsd.citationTag}, Buys **${evMap.buys24h.formattedValue}** ${evMap.buys24h.citationTag}, Sells **${evMap.sells24h.formattedValue}** ${evMap.sells24h.citationTag}`,
    `- **Constant-Product AMM Impact:** Slippage **${evMap.priceImpactPct.formattedValue}** ${evMap.priceImpactPct.citationTag} (est. cost **${evMap.estimatedSlippageCostUsd.formattedValue}** ${evMap.estimatedSlippageCostUsd.citationTag})`,
    `- **Solana Mainnet SPL Mint Audit:** mintAuthorityOption=\`${evMap.mintAuthorityOption.formattedValue}\` ${evMap.mintAuthorityOption.citationTag}, freezeAuthorityOption=\`${evMap.freezeAuthorityOption.formattedValue}\` ${evMap.freezeAuthorityOption.citationTag}`,
    `- **Triggered Policy Codes:** ${reasonCodes.length ? reasonCodes.map((c) => `\`${c}\``).join(", ") : "`NONE (ALL_RULES_PASSED)`"}`,
  ];
  const dueDiligenceMemo = memoLines.join("\n");

  return {
    decisionId,
    decisionDigest,
    verdict,
    reasonCodes,
    token: {
      mint: tokenMint,
      symbol,
      name: tokenName,
      decimals: mintAudit?.decimals ?? pool?.baseDecimals ?? null,
    },
    pool: {
      address: poolAddress,
      name: pool?.name || `${symbol} / SOL`,
      dex: dexName,
      poolPriceUsd: refPriceUsd,
      poolTvlUsd: roundTo(poolTvlUsd, 2),
      volume24hUsd: roundTo(volume24hUsd, 2),
      buys24h,
      sells24h,
      metadataSanitized: Boolean(pool?.metadataSanitized),
    },
    swap: {
      side: cleanSide,
      amountUsd: roundTo(tradeAmountUsd, 2),
      quotedPriceUsd: roundTo(effectiveQuotedPriceUsd, 10),
      refPriceUsd,
      cgTokenPriceUsd: simplePriceNum,
      simulatedQuoteBpsOffset: bpsOffset,
      quoteDivergencePct: roundTo(quoteDivergencePct, 4),
      cgSimpleDivergencePct: cgSimpleDivergencePct !== null ? roundTo(cgSimpleDivergencePct, 4) : null,
      priceImpactPct: roundTo(priceImpactPct, 4),
      estimatedSlippageCostUsd: roundTo(estimatedSlippageCostUsd, 4),
    },
    onChainSecurity: {
      mintAuthorityOption: mintOption,
      mintAuthorityActive: mintActive,
      mintAuthority: mintAudit?.mintAuthority ?? null,
      freezeAuthorityOption: freezeOption,
      freezeAuthorityActive: freezeActive,
      freezeAuthority: mintAudit?.freezeAuthority ?? null,
      tokenStandard: mintAudit?.tokenStandard ?? "SPL-Token",
      mainnetSlot: solSlot,
      mintAuditSource: mintAudit?.dataSource ?? "unavailable",
    },
    policy: effectivePolicy,
    ruleEvaluations,
    evidence,
    dueDiligenceMemo,
    groundedMemo: dueDiligenceMemo,
    evaluatedAtUtc: timestampUtc,
  };
}

/**
 * Autonomous Watchdog Screener: runs the guardrail policy across live Solana trending/new pools.
 */
export function screenWatchlist(pools = [], mintAuditsByMint = {}, policy = {}, options = {}) {
  const effectivePolicy = normalizePolicy(policy);
  const probeAmountUsd = Number(options.amountUsd) > 0 ? Number(options.amountUsd) : 1000;
  const timestampUtc = options.timestampUtc || new Date().toISOString();

  const results = [];
  let allowCount = 0;
  let warnCount = 0;
  let blockCount = 0;
  const ruleTriggerCounts = {};

  for (const pool of pools) {
    if (!pool || !Number(pool.poolPriceUsd) || Number(pool.poolPriceUsd) <= 0) continue;
    const mintAudit = pool.baseMint ? mintAuditsByMint[pool.baseMint] || null : null;

    const decision = evaluateSwapPolicy({
      pool,
      mintAudit,
      cgTokenPriceUsd: null,
      poolEndpoint: pool.endpoint || "coingecko:onchain/solana/trending_pools",
      side: "BUY",
      amountUsd: probeAmountUsd,
      simulatedQuoteBpsOffset: 0,
      policy: effectivePolicy,
      timestampUtc,
    });

    if (decision.verdict === "ALLOW") allowCount += 1;
    else if (decision.verdict === "WARN") warnCount += 1;
    else blockCount += 1;

    for (const code of decision.reasonCodes) {
      ruleTriggerCounts[code] = (ruleTriggerCounts[code] || 0) + 1;
    }

    results.push({
      poolAddress: decision.pool.address,
      name: decision.pool.name,
      baseSymbol: decision.token.symbol,
      baseMint: decision.token.mint,
      dexName: decision.pool.dex,
      feedSource: pool.feedSource || "trending",
      poolPriceUsd: decision.pool.poolPriceUsd,
      poolTvlUsd: decision.pool.poolTvlUsd,
      volume24hUsd: decision.pool.volume24hUsd,
      buys24h: decision.pool.buys24h,
      sells24h: decision.pool.sells24h,
      priceImpactPct: decision.swap.priceImpactPct,
      mintAuthorityOption: decision.onChainSecurity.mintAuthorityOption,
      mintAuthorityActive: decision.onChainSecurity.mintAuthorityActive,
      freezeAuthorityOption: decision.onChainSecurity.freezeAuthorityOption,
      freezeAuthorityActive: decision.onChainSecurity.freezeAuthorityActive,
      verdict: decision.verdict,
      reasonCodes: decision.reasonCodes,
      decisionId: decision.decisionId,
      decisionDigest: decision.decisionDigest,
      metadataSanitized: decision.pool.metadataSanitized,
      dataSource: pool.dataSource || "live",
    });
  }

  const totalPools = results.length;
  return {
    probeAmountUsd,
    policy: effectivePolicy,
    summary: {
      totalPools,
      allowCount,
      warnCount,
      blockCount,
      allowRatePct: totalPools ? roundTo((allowCount / totalPools) * 100, 2) : 0,
      warnRatePct: totalPools ? roundTo((warnCount / totalPools) * 100, 2) : 0,
      blockRatePct: totalPools ? roundTo((blockCount / totalPools) * 100, 2) : 0,
      ruleTriggerCounts,
    },
    results,
    screenedAtUtc: timestampUtc,
  };
}

/**
 * High-level async orchestrator combining CoinGecko On-Chain + Simple Price + Solana Mainnet RPC.
 */
export async function evaluateAgentSwap({ cgClient, solanaClient, input }) {
  const {
    tokenQueryOrMint,
    token,
    side = "BUY",
    amountUsd = 500,
    quotedPriceUsd = null,
    quoteOffsetBps,
    simulatedQuoteBpsOffset,
    policy = {},
  } = input || {};

  const query = tokenQueryOrMint || token;
  const effectiveOffsetBps =
    simulatedQuoteBpsOffset !== undefined
      ? Number(simulatedQuoteBpsOffset)
      : quoteOffsetBps !== undefined
        ? Number(quoteOffsetBps)
        : 0;

  const toolTrace = [];
  const t0 = Date.now();
  const resolved = await cgClient.resolveToken(query);
  toolTrace.push({
    step: 1,
    tool: "coingecko_resolve_token_and_pool",
    durationMs: Date.now() - t0,
    dataSource: resolved.poolDataSource,
    endpoint: resolved.poolEndpoint,
    summary: `Resolved ${resolved.symbol} (${resolved.mint}) pool ${resolved.bestPool.poolAddress} @ ${fmtUsd(resolved.bestPool.poolPriceUsd)}`,
  });

  toolTrace.push({
    step: 2,
    tool: "coingecko_simple_token_price",
    durationMs: 0,
    dataSource: resolved.simpleDataSource,
    endpoint: resolved.simpleEndpoint,
    summary:
      resolved.cgTokenPriceUsd !== null
        ? `Simple token price ${fmtUsd(resolved.cgTokenPriceUsd)}`
        : "Simple price unavailable on public rate burst; using On-Chain Pool Reference",
  });

  const t1 = Date.now();
  const mintAudit = await solanaClient.auditMint(resolved.mint);
  toolTrace.push({
    step: 3,
    tool: "solana_mainnet_decode_spl_mint",
    durationMs: Date.now() - t1,
    dataSource: mintAudit.dataSource,
    endpoint: `slot-${mintAudit.slot || "unavailable"}`,
    summary: `Decoded 82-byte SPL Mint: mintOpt=${mintAudit.mintAuthorityOption}, freezeOpt=${mintAudit.freezeAuthorityOption}`,
  });

  const t2 = Date.now();
  const decision = evaluateSwapPolicy({
    pool: resolved.bestPool,
    mintAudit,
    cgTokenPriceUsd: resolved.cgTokenPriceUsd,
    poolEndpoint: resolved.poolEndpoint,
    simpleEndpoint: resolved.simpleEndpoint,
    side,
    amountUsd,
    quotedPriceUsd,
    simulatedQuoteBpsOffset: effectiveOffsetBps,
    policy,
  });

  toolTrace.push({
    step: 4,
    tool: "guardrail_policy_engine",
    durationMs: Date.now() - t2,
    dataSource: "deterministic_amm_math",
    endpoint: "5-hard-rules+sha256",
    summary: `Verdict=${decision.verdict}, reasons=[${decision.reasonCodes.join(", ")}]`,
  });

  return {
    ...decision,
    dataSources: {
      coingeckoPool: resolved.poolDataSource,
      coingeckoSimple: resolved.simpleDataSource,
      solanaMainnet: mintAudit.dataSource,
    },
    alternativePools: resolved.topPools.slice(1).map((p) => ({
      poolAddress: p.poolAddress,
      name: p.name,
      dexName: p.dexName,
      poolPriceUsd: p.poolPriceUsd,
      reserveUsd: p.reserveUsd,
      volume24hUsd: p.volume24hUsd,
    })),
    toolTrace,
  };
}
