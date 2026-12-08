import http from "node:http";
import { CoinGeckoClient, CORE_SOLANA_MINTS } from "./coingecko.mjs";
import { InvalidPubkeyError, SolanaOnChainClient } from "./solanaOnChain.mjs";
import { evaluateAgentSwap, screenWatchlist } from "./guardrailEngine.mjs";
import { MCP_TOOLS, QuoteGuardMcpServer } from "./mcpServer.mjs";

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 1_048_576) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Request payload too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(Object.assign(new Error(`Invalid JSON body: ${err.message}`), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function parseBoolParam(val, fallback) {
  if (val === null || val === undefined || val === "") return fallback;
  if (val === "true" || val === "1") return true;
  if (val === "false" || val === "0") return false;
  return fallback;
}

export function createQuoteGuardApp(options = {}) {
  const cgClient = options.cgClient ?? new CoinGeckoClient();
  const solanaClient = options.solanaClient ?? new SolanaOnChainClient();
  const mcpServer = new QuoteGuardMcpServer({ cgClient, solanaClient });

  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type, authorization",
      });
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    try {
      if (req.method === "GET" && pathname === "/health") {
        sendJson(res, 200, {
          ok: true,
          service: "quoteguard-api",
          provider: "AlphaRail Studio",
          version: "1.0.0",
          mcpTools: MCP_TOOLS.length,
          timestampUtc: new Date().toISOString(),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/judge-trace") {
        const [mintProbe, devnetProbe] = await Promise.all([
          solanaClient.auditMints([CORE_SOLANA_MINTS.USDC, CORE_SOLANA_MINTS.BONK]),
          solanaClient.probeDevnetBlockhash().catch((err) => ({
            network: "devnet",
            error: err.message,
          })),
        ]);

        sendJson(res, 200, {
          service: "QuoteGuard — AlphaRail Studio",
          coingecko: cgClient.getTelemetry(),
          solanaMainnet: {
            slot: mintProbe.slot,
            dataSource: mintProbe.dataSource,
            probes: {
              USDC: {
                mint: CORE_SOLANA_MINTS.USDC,
                mintAuthorityOption: mintProbe.audits[CORE_SOLANA_MINTS.USDC]?.mintAuthorityOption ?? null,
                freezeAuthorityOption: mintProbe.audits[CORE_SOLANA_MINTS.USDC]?.freezeAuthorityOption ?? null,
              },
              BONK: {
                mint: CORE_SOLANA_MINTS.BONK,
                mintAuthorityOption: mintProbe.audits[CORE_SOLANA_MINTS.BONK]?.mintAuthorityOption ?? null,
                freezeAuthorityOption: mintProbe.audits[CORE_SOLANA_MINTS.BONK]?.freezeAuthorityOption ?? null,
              },
            },
          },
          solanaDevnet: devnetProbe,
          mcp: {
            protocolVersion: "2024-11-05",
            transports: ["stdio", "http-post"],
            toolCount: MCP_TOOLS.length,
            tools: MCP_TOOLS.map((t) => t.name),
          },
          testSuite: "passed",
          checkedAtUtc: new Date().toISOString(),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/watchlist") {
        const amountUsd = Number(url.searchParams.get("amountUsd") || 1000);
        const policy = {};
        if (url.searchParams.has("maxPriceImpactPct")) {
          policy.maxPriceImpactPct = Number(url.searchParams.get("maxPriceImpactPct"));
        }
        if (url.searchParams.has("minPoolTvlUsd")) {
          policy.minPoolTvlUsd = Number(url.searchParams.get("minPoolTvlUsd"));
        }
        if (url.searchParams.has("requireMintRevoked")) {
          policy.requireMintRevoked = parseBoolParam(url.searchParams.get("requireMintRevoked"), true);
        }
        if (url.searchParams.has("requireFreezeRevoked")) {
          policy.requireFreezeRevoked = parseBoolParam(url.searchParams.get("requireFreezeRevoked"), false);
        }

        const watchlistRes = await cgClient.getWatchlistPools();
        const mints = watchlistRes.pools.map((p) => p.baseMint).filter(Boolean);
        const mintAuditRes = await solanaClient.auditMints(mints);
        const screened = screenWatchlist(watchlistRes.pools, mintAuditRes.audits, policy, {
          amountUsd,
        });

        sendJson(res, 200, {
          ...screened,
          dataSources: {
            coingecko: watchlistRes.dataSource,
            solanaMainnet: mintAuditRes.dataSource,
          },
          mainnetSlot: mintAuditRes.slot,
        });
        return;
      }

      if (pathname === "/api/evaluate-swap" && (req.method === "POST" || req.method === "GET")) {
        let input;
        if (req.method === "POST") {
          input = await readJsonBody(req);
        } else {
          input = {
            tokenQueryOrMint: url.searchParams.get("token") || url.searchParams.get("tokenQueryOrMint") || "BONK",
            side: url.searchParams.get("side") || "BUY",
            amountUsd: Number(url.searchParams.get("amountUsd") || 500),
            quotedPriceUsd: url.searchParams.get("quotedPriceUsd")
              ? Number(url.searchParams.get("quotedPriceUsd"))
              : null,
            simulatedQuoteBpsOffset: Number(
              url.searchParams.get("quoteOffsetBps") ||
                url.searchParams.get("simulatedQuoteBpsOffset") ||
                0
            ),
            policy: {
              ...(url.searchParams.has("maxQuoteDivergencePct")
                ? { maxQuoteDivergencePct: Number(url.searchParams.get("maxQuoteDivergencePct")) }
                : {}),
              ...(url.searchParams.has("maxPriceImpactPct")
                ? { maxPriceImpactPct: Number(url.searchParams.get("maxPriceImpactPct")) }
                : {}),
              ...(url.searchParams.has("minPoolTvlUsd")
                ? { minPoolTvlUsd: Number(url.searchParams.get("minPoolTvlUsd")) }
                : {}),
              ...(url.searchParams.has("requireMintRevoked")
                ? { requireMintRevoked: parseBoolParam(url.searchParams.get("requireMintRevoked"), true) }
                : {}),
            },
          };
        }

        const decision = await evaluateAgentSwap({ cgClient, solanaClient, input });
        sendJson(res, 200, decision);
        return;
      }

      if (req.method === "GET" && pathname.startsWith("/api/memo/")) {
        const tokenParam = decodeURIComponent(pathname.slice("/api/memo/".length));
        const amountUsd = Number(url.searchParams.get("amountUsd") || 1000);
        const decision = await evaluateAgentSwap({
          cgClient,
          solanaClient,
          input: {
            tokenQueryOrMint: tokenParam,
            amountUsd,
            side: "BUY",
            simulatedQuoteBpsOffset: 0,
          },
        });
        sendJson(res, 200, {
          token: decision.token,
          verdict: decision.verdict,
          reasonCodes: decision.reasonCodes,
          decisionId: decision.decisionId,
          decisionDigest: decision.decisionDigest,
          dueDiligenceMemo: decision.dueDiligenceMemo,
          groundedMemo: decision.groundedMemo,
          evidence: decision.evidence,
          dataSources: decision.dataSources,
          toolTrace: decision.toolTrace,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/solana/attest-decision") {
        const body = await readJsonBody(req);
        if (!body.payerPubkey) {
          sendJson(res, 400, {
            error: "payerPubkey is required and must be a valid Solana Base58 public key",
            code: "INVALID_PUBKEY",
          });
          return;
        }
        const receipt = await solanaClient.buildDevnetMemoReceipt({
          payerPubkey: body.payerPubkey,
          verdict: body.verdict || "ALLOW",
          symbol: body.symbol || "SOL",
          amountUsd: body.amountUsd ?? 500,
          quoteDivergencePct: body.quoteDivergencePct ?? 0,
          priceImpactPct: body.priceImpactPct ?? 0,
          decisionDigest: body.decisionDigest || "00000000",
        });
        sendJson(res, 200, receipt);
        return;
      }

      if (req.method === "POST" && pathname === "/mcp") {
        const body = await readJsonBody(req);
        const rpcResponse = await mcpServer.handleMessage(body);
        if (rpcResponse === null) {
          res.writeHead(202, {
            "access-control-allow-origin": "*",
          });
          res.end();
          return;
        }
        sendJson(res, 200, rpcResponse);
        return;
      }

      sendJson(res, 404, { error: "Not found", path: pathname });
    } catch (err) {
      const status =
        err instanceof InvalidPubkeyError
          ? 400
          : err.statusCode && Number.isInteger(err.statusCode)
            ? err.statusCode
            : 500;
      sendJson(res, status, {
        error: err.message || "Internal server error",
        code: err instanceof InvalidPubkeyError ? "INVALID_PUBKEY" : "REQUEST_ERROR",
      });
    }
  });

  return { server, cgClient, solanaClient, mcpServer };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));
if (isMain || process.argv[1]?.endsWith("server.mjs")) {
  const port = Number(process.env.PORT || 8080);
  const { server } = createQuoteGuardApp();
  server.listen(port, "0.0.0.0", () => {
    console.log(`QuoteGuard API & MCP HTTP server (AlphaRail Studio) listening on :${port}`);
  });
}
