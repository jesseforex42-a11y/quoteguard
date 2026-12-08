import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizePoolRecord, sanitizeText } from "./sanitize.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.resolve(__dirname, "../data/market-snapshot.json");

export const CORE_SOLANA_MINTS = {
  SOL: "So11111111111111111111111111111111111111112",
  USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  JUP: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  BONK: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  WIF: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
  RAY: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
};

const CACHE_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 6_500;

let snapshotCache = null;
function loadSnapshot() {
  if (snapshotCache) return snapshotCache;
  const raw = fs.readFileSync(SNAPSHOT_PATH, "utf8");
  snapshotCache = JSON.parse(raw);
  return snapshotCache;
}

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Parse CoinGecko On-Chain JSON:API pool resource + `included` token/dex map.
 * @param {any} item
 * @param {Map<string, any>} includedMap
 * @param {string} feedSource
 */
function normalizePool(item, includedMap, feedSource = "trending") {
  const attrs = item?.attributes || {};
  const rels = item?.relationships || {};

  const baseTokenId = rels?.base_token?.data?.id || "";
  const quoteTokenId = rels?.quote_token?.data?.id || "";
  const dexId = rels?.dex?.data?.id || "";

  const baseInc = includedMap.get(baseTokenId)?.attributes || {};
  const quoteInc = includedMap.get(quoteTokenId)?.attributes || {};
  const dexInc = includedMap.get(dexId)?.attributes || {};

  const poolName = String(attrs.name || "");
  const [parsedBase, parsedQuote] = poolName.split("/").map((s) => s?.trim());

  const baseMint =
    baseInc.address ||
    (baseTokenId.startsWith("solana_") ? baseTokenId.slice("solana_".length) : "");
  const quoteMint =
    quoteInc.address ||
    (quoteTokenId.startsWith("solana_") ? quoteTokenId.slice("solana_".length) : "");

  const h24Tx = attrs.transactions?.h24 || {};
  const h1Tx = attrs.transactions?.h1 || {};

  return sanitizePoolRecord({
    poolAddress: attrs.address || (item?.id?.startsWith("solana_") ? item.id.slice(7) : item?.id || ""),
    name: poolName || `${baseInc.symbol || "TOKEN"} / ${quoteInc.symbol || "SOL"}`,
    dexId: dexId || "solana-dex",
    dexName: dexInc.name || dexId || "Solana DEX",
    feedSource,
    createdAt: attrs.pool_created_at || null,
    baseMint,
    baseSymbol: baseInc.symbol || parsedBase || "UNKNOWN",
    baseName: baseInc.name || baseInc.symbol || parsedBase || "Unknown Token",
    baseDecimals: baseInc.decimals ?? null,
    quoteMint,
    quoteSymbol: quoteInc.symbol || parsedQuote || "SOL",
    poolPriceUsd: toNum(attrs.base_token_price_usd, 0),
    quoteTokenPriceUsd: toNum(attrs.quote_token_price_usd, 0),
    reserveUsd: toNum(attrs.reserve_in_usd, 0),
    fdvUsd: toNum(attrs.fdv_usd, 0),
    marketCapUsd: toNum(attrs.market_cap_usd, 0),
    volume24hUsd: toNum(attrs.volume_usd?.h24, 0),
    volume1hUsd: toNum(attrs.volume_usd?.h1, 0),
    priceChange24hPct: toNum(attrs.price_change_percentage?.h24, 0),
    priceChange1hPct: toNum(attrs.price_change_percentage?.h1, 0),
    buys24h: toNum(h24Tx.buys, 0),
    sells24h: toNum(h24Tx.sells, 0),
    buyers24h: toNum(h24Tx.buyers, 0),
    sellers24h: toNum(h24Tx.sellers, 0),
    buys1h: toNum(h1Tx.buys, 0),
    sells1h: toNum(h1Tx.sells, 0),
  });
}

function buildIncludedMap(included = []) {
  const map = new Map();
  for (const inc of included || []) {
    if (inc?.id) map.set(inc.id, inc);
  }
  return map;
}

export class CoinGeckoClient {
  constructor(options = {}) {
    this.apiKey = options.apiKey ?? process.env.COINGECKO_API_KEY ?? "";
    this.apiTier = options.apiTier ?? process.env.COINGECKO_API_TIER ?? (this.apiKey ? "demo" : "public");
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
    this.cache = new Map();
    this.inflight = new Map();
    this.telemetry = {
      mode: this.apiKey ? `api-key-${this.apiTier}` : "public-onchain+simple",
      cacheTtlMs: this.cacheTtlMs,
      liveFetches: 0,
      cacheHits: 0,
      staleFallbacks: 0,
      snapshotFallbacks: 0,
      rateLimitHits429: 0,
      last429AtUtc: null,
      lastSuccessAtUtc: null,
    };
  }

  getHeaders() {
    const headers = { accept: "application/json" };
    if (this.apiKey) {
      if (this.apiTier === "pro") {
        headers["x-cg-pro-api-key"] = this.apiKey;
      } else {
        headers["x-cg-demo-api-key"] = this.apiKey;
      }
    }
    return headers;
  }

  getOnChainBaseUrl() {
    if (this.apiKey && this.apiTier === "pro") {
      return "https://pro-api.coingecko.com/api/v3/onchain";
    }
    return "https://api.geckoterminal.com/api/v2";
  }

  getSimpleBaseUrl() {
    if (this.apiKey && this.apiTier === "pro") {
      return "https://pro-api.coingecko.com/api/v3";
    }
    return "https://api.coingecko.com/api/v3";
  }

  /**
   * 60s SWR + in-flight dedup + 429 stale/snapshot fallback fetcher.
   */
  async fetchWithSwr(cacheKey, url, snapshotBuilder) {
    const now = Date.now();
    const cached = this.cache.get(cacheKey);
    if (cached && now - cached.storedAtMs < this.cacheTtlMs) {
      this.telemetry.cacheHits += 1;
      return {
        data: cached.data,
        dataSource: "cached-swr",
        endpoint: url,
        fetchedAtUtc: cached.fetchedAtUtc,
        cacheAgeMs: now - cached.storedAtMs,
      };
    }

    if (this.inflight.has(cacheKey)) {
      return this.inflight.get(cacheKey);
    }

    const promise = (async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        let res;
        try {
          res = await this.fetchImpl(url, {
            headers: this.getHeaders(),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }

        if (res.status === 429) {
          this.telemetry.rateLimitHits429 += 1;
          this.telemetry.last429AtUtc = new Date().toISOString();
          throw new Error(`HTTP 429 rate limited on ${url}`);
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} on ${url}`);
        }

        const json = await res.json();
        if (json?.status?.error_code) {
          throw new Error(`CoinGecko error ${json.status.error_code}: ${json.status.error_message || "unknown"}`);
        }

        const fetchedAtUtc = new Date().toISOString();
        this.telemetry.liveFetches += 1;
        this.telemetry.lastSuccessAtUtc = fetchedAtUtc;
        this.cache.set(cacheKey, {
          data: json,
          storedAtMs: Date.now(),
          fetchedAtUtc,
        });

        return {
          data: json,
          dataSource: "live",
          endpoint: url,
          fetchedAtUtc,
          cacheAgeMs: 0,
        };
      } catch (err) {
        if (cached) {
          this.telemetry.staleFallbacks += 1;
          return {
            data: cached.data,
            dataSource: "cached-swr",
            endpoint: url,
            fetchedAtUtc: cached.fetchedAtUtc,
            cacheAgeMs: Date.now() - cached.storedAtMs,
            fallbackReason: err.message,
          };
        }

        const snapData = snapshotBuilder(loadSnapshot());
        if (snapData) {
          this.telemetry.snapshotFallbacks += 1;
          return {
            data: snapData,
            dataSource: "captured-snapshot",
            endpoint: url,
            fetchedAtUtc: loadSnapshot().capturedAt,
            cacheAgeMs: null,
            fallbackReason: err.message,
          };
        }
        throw err;
      } finally {
        this.inflight.delete(cacheKey);
      }
    })();

    this.inflight.set(cacheKey, promise);
    return promise;
  }

  /**
   * Fetch CoinGecko Simple Token Price for a single Solana mint.
   */
  async getSimpleTokenPrice(mint) {
    const base = this.getSimpleBaseUrl();
    const url = `${base}/simple/token_price/solana?contract_addresses=${encodeURIComponent(
      mint
    )}&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true`;

    const res = await this.fetchWithSwr(`simple:${mint}`, url, (snap) => {
      const entry = snap.simplePrices?.[mint];
      if (!entry) return null;
      return { [mint]: entry };
    });

    const entry = res.data?.[mint] || res.data?.[mint.toLowerCase()] || null;
    return {
      mint,
      cgTokenPriceUsd: entry ? toNum(entry.usd, null) : null,
      change24hPct: entry ? toNum(entry.usd_24h_change, null) : null,
      volume24hUsd: entry ? toNum(entry.usd_24h_vol, null) : null,
      dataSource: res.dataSource,
      endpoint: url,
      fetchedAtUtc: res.fetchedAtUtc,
    };
  }

  /**
   * Fetch trending + new Solana pools for watchlist screening and symbol lookup.
   */
  async getWatchlistPools() {
    const base = this.getOnChainBaseUrl();
    const trendingUrl = `${base}/networks/solana/trending_pools?include=base_token,quote_token,dex&page=1`;
    const newPoolsUrl = `${base}/networks/solana/new_pools?include=base_token,quote_token,dex&page=1`;

    const [trendingRes, newRes] = await Promise.all([
      this.fetchWithSwr("pools:trending", trendingUrl, (snap) => snap.trendingPools),
      this.fetchWithSwr("pools:new", newPoolsUrl, (snap) =>
        snap.newPools?.data?.length ? snap.newPools : snap.trendingPools
      ),
    ]);

    const seen = new Set();
    const pools = [];

    const addFeed = (res, feedLabel) => {
      const rawData = res.data?.data || [];
      const incMap = buildIncludedMap(res.data?.included || []);
      for (const item of rawData) {
        const normalized = normalizePool(item, incMap, feedLabel);
        if (!normalized.poolAddress || seen.has(normalized.poolAddress)) continue;
        seen.add(normalized.poolAddress);
        pools.push({
          ...normalized,
          dataSource: res.dataSource,
          endpoint: res.endpoint,
          fetchedAtUtc: res.fetchedAtUtc,
        });
      }
    };

    addFeed(trendingRes, "trending");
    if (newRes.data?.data?.length) {
      addFeed(newRes, "new");
    }

    const sources = [trendingRes.dataSource, newRes.dataSource];
    const dataSource = sources.every((s) => s === "live")
      ? "live"
      : sources.includes("captured-snapshot")
        ? "captured-snapshot"
        : "cached-swr";

    return {
      pools,
      dataSource,
      endpoints: [trendingUrl, newPoolsUrl],
      fetchedAtUtc: trendingRes.fetchedAtUtc || new Date().toISOString(),
    };
  }

  /**
   * Fetch pools for a specific Solana token mint.
   */
  async getTokenPools(mint) {
    const base = this.getOnChainBaseUrl();
    const url = `${base}/networks/solana/tokens/${encodeURIComponent(
      mint
    )}/pools?include=base_token,quote_token,dex&page=1`;

    const res = await this.fetchWithSwr(`token_pools:${mint}`, url, (snap) => {
      const entry = snap.tokenPools?.[mint];
      if (entry?.data?.length) return entry;
      return null;
    });

    const incMap = buildIncludedMap(res.data?.included || []);
    const pools = (res.data?.data || []).map((item) => ({
      ...normalizePool(item, incMap, "token_pools"),
      dataSource: res.dataSource,
      endpoint: url,
      fetchedAtUtc: res.fetchedAtUtc,
    }));

    return {
      pools,
      dataSource: res.dataSource,
      endpoint: url,
      fetchedAtUtc: res.fetchedAtUtc,
    };
  }

  /**
   * Resolve any token query (symbol like BONK, SOL, JUP or Base58 mint) into
   * CoinGecko On-Chain pools + Simple Token Price.
   */
  async resolveToken(tokenQueryOrMint) {
    const rawQuery = sanitizeText(String(tokenQueryOrMint || ""));
    if (!rawQuery) {
      throw new Error("tokenQueryOrMint is required");
    }

    const upper = rawQuery.toUpperCase();
    let resolvedMint = CORE_SOLANA_MINTS[upper] || null;

    // Check if query looks like a Base58 mint address
    if (!resolvedMint && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(rawQuery)) {
      resolvedMint = rawQuery;
    }

    let watchlistMatchPool = null;
    if (!resolvedMint) {
      const watchlist = await this.getWatchlistPools();
      watchlistMatchPool =
        watchlist.pools.find(
          (p) =>
            p.baseSymbol.toUpperCase() === upper ||
            p.baseName.toUpperCase() === upper ||
            p.poolAddress === rawQuery
        ) || null;
      if (watchlistMatchPool?.baseMint) {
        resolvedMint = watchlistMatchPool.baseMint;
      }
    }

    if (!resolvedMint) {
      throw new Error(`Unable to resolve Solana token or pool for "${rawQuery}"`);
    }

    const [poolsRes, simpleRes] = await Promise.all([
      this.getTokenPools(resolvedMint).catch(() => ({
        pools: [],
        dataSource: "captured-snapshot",
        endpoint: `${this.getOnChainBaseUrl()}/networks/solana/tokens/${resolvedMint}/pools`,
        fetchedAtUtc: new Date().toISOString(),
      })),
      this.getSimpleTokenPrice(resolvedMint).catch(() => ({
        mint: resolvedMint,
        cgTokenPriceUsd: null,
        change24hPct: null,
        volume24hUsd: null,
        dataSource: "unavailable",
        endpoint: `${this.getSimpleBaseUrl()}/simple/token_price/solana?contract_addresses=${resolvedMint}`,
        fetchedAtUtc: new Date().toISOString(),
      })),
    ]);

    let pools = poolsRes.pools.filter((p) => p.baseMint === resolvedMint);
    if (!pools.length) {
      const quoteOriented = poolsRes.pools
        .filter((p) => p.quoteMint === resolvedMint && Number(p.quoteTokenPriceUsd) > 0)
        .map((p) => ({
          ...p,
          baseMint: resolvedMint,
          baseSymbol: p.quoteSymbol || upper,
          baseName:
            (p.quoteSymbol || upper).toUpperCase() === "USDC"
              ? "USD Coin"
              : (p.quoteSymbol || upper),
          quoteMint: p.baseMint,
          quoteSymbol: p.baseSymbol,
          poolPriceUsd: Number(p.quoteTokenPriceUsd),
          quoteTokenPriceUsd: Number(p.poolPriceUsd),
          orientedFromQuote: true,
        }));
      if (quoteOriented.length) {
        pools = quoteOriented;
      }
    }
    if (!pools.length) {
      pools = poolsRes.pools.filter((p) => !p.baseMint);
    }
    if (!pools.length && watchlistMatchPool) {
      pools = [watchlistMatchPool];
    }
    if (!pools.length) {
      throw new Error(`No CoinGecko On-Chain liquidity pools found for Solana mint ${resolvedMint}`);
    }

    // Select highest-TVL active pool as canonical pool reference
    const sortedPools = [...pools].sort((a, b) => b.reserveUsd - a.reserveUsd);
    const bestPool = sortedPools[0];

    const dataSources = [poolsRes.dataSource, simpleRes.dataSource].filter(
      (s) => s && s !== "unavailable"
    );
    const dataSource = dataSources.includes("captured-snapshot")
      ? "captured-snapshot"
      : dataSources.every((s) => s === "live")
        ? "live"
        : "cached-swr";

    return {
      mint: resolvedMint,
      symbol: bestPool.baseSymbol || upper,
      name: bestPool.baseName || bestPool.baseSymbol || upper,
      bestPool,
      topPools: sortedPools.slice(0, 5),
      cgTokenPriceUsd: simpleRes.cgTokenPriceUsd,
      cgSimpleChange24hPct: simpleRes.change24hPct,
      cgSimpleVolume24hUsd: simpleRes.volume24hUsd,
      poolEndpoint: poolsRes.endpoint,
      simpleEndpoint: simpleRes.endpoint,
      simpleDataSource: simpleRes.dataSource,
      poolDataSource: poolsRes.dataSource,
      dataSource,
      fetchedAtUtc: bestPool.fetchedAtUtc || poolsRes.fetchedAtUtc,
    };
  }

  getTelemetry() {
    return {
      ...this.telemetry,
      cacheEntries: this.cache.size,
      snapshotCapturedAt: loadSnapshot().capturedAt,
    };
  }
}
