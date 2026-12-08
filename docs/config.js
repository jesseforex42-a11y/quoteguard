// QuoteGuard Console Runtime Configuration (AlphaRail Studio)
// Zero-build static configuration for GitHub Pages (/docs) and local verification.

window.QUOTEGUARD_CONFIG = Object.freeze({
  appName: "QuoteGuard",
  provider: "AlphaRail Studio",
  apiBaseUrl: "https://quoteguard-api-814530091538.us-west1.run.app",
  coingeckoAttributionUrl: "https://www.coingecko.com/en/api",
  defaultTestPubkey: "11111111111111111111111111111111",
  defaultPolicy: {
    maxQuoteDivergencePct: 2.5,
    maxPriceImpactPct: 2.0,
    minPoolTvlUsd: 50000,
    requireMintRevoked: true,
    requireFreezeRevoked: false,
    minSells24h: 5,
  },
  quickTokens: ["SOL", "BONK", "JUP", "WIF", "RAY", "USDC"],
  quickAmountsUsd: [250, 500, 2500, 25000],
  mcpConfigExample: {
    mcpServers: {
      quoteguard: {
        command: "node",
        args: ["backend/src/mcpCli.mjs"],
        env: {
          COINGECKO_API_KEY: "",
        },
      },
    },
  },
});
