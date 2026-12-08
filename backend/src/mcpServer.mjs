import { evaluateAgentSwap, screenWatchlist } from "./guardrailEngine.mjs";
import { InvalidPubkeyError } from "./solanaOnChain.mjs";

export const MCP_PROTOCOL_VERSION = "2024-11-05";

export const MCP_TOOLS = [
  {
    name: "evaluate_agent_swap",
    description:
      "Evaluate a proposed Solana swap against 5 deterministic QuoteGuard policy rules grounded in CoinGecko On-Chain pools, CoinGecko Simple Token Price, and live Solana Mainnet SPL Mint authority decoding. Returns ALLOW/WARN/BLOCK, exact reasonCodes, inline-cited dueDiligenceMemo, evidence[], and SHA-256 decisionDigest.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["tokenQueryOrMint", "amountUsd"],
      properties: {
        tokenQueryOrMint: {
          type: "string",
          description: "Solana token symbol (e.g. SOL, BONK, JUP, WIF, RAY, USDC) or Base58 SPL mint address.",
        },
        side: {
          type: "string",
          enum: ["BUY", "SELL"],
          default: "BUY",
          description: "Swap direction.",
        },
        amountUsd: {
          type: "number",
          minimum: 0.01,
          description: "Proposed swap notional size in USD.",
        },
        quotedPriceUsd: {
          type: "number",
          minimum: 0,
          description: "Optional DEX router quoted price in USD to audit against CoinGecko On-Chain reference.",
        },
        simulatedQuoteBpsOffset: {
          type: "number",
          default: 0,
          description: "Optional simulated quote divergence in basis points (e.g. 800 = +8% MEV sandwich quote) for adversarial testing.",
        },
        policy: {
          type: "object",
          description: "Optional policy threshold overrides.",
          properties: {
            maxQuoteDivergencePct: { type: "number", default: 2.5 },
            maxPriceImpactPct: { type: "number", default: 2.0 },
            minPoolTvlUsd: { type: "number", default: 50000 },
            requireMintRevoked: { type: "boolean", default: true },
            requireFreezeRevoked: { type: "boolean", default: false },
            minSells24h: { type: "integer", default: 5 },
          },
        },
      },
    },
  },
  {
    name: "run_due_diligence_memo",
    description:
      "Generate a 100% grounded pre-flight due-diligence Markdown memo for a Solana token using CoinGecko On-Chain pool telemetry and Solana Mainnet SPL Mint decoding, where every figure carries an inline [src:...] citation.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["tokenQueryOrMint"],
      properties: {
        tokenQueryOrMint: {
          type: "string",
          description: "Solana token symbol or Base58 mint address.",
        },
        amountUsd: {
          type: "number",
          default: 1000,
          description: "Reference trade size in USD for AMM slippage modeling.",
        },
      },
    },
  },
  {
    name: "screen_agent_watchlist",
    description:
      "Autonomously screen trending and newly created Solana DEX pools from CoinGecko On-Chain combined with batch Solana Mainnet SPL Mint authority decoding, classifying every pool into ALLOW, WARN, or BLOCK.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        amountUsd: {
          type: "number",
          default: 1000,
          description: "Probe swap size in USD used to model AMM price impact across all pools.",
        },
        policy: {
          type: "object",
          description: "Optional policy overrides.",
          properties: {
            maxPriceImpactPct: { type: "number", default: 2.0 },
            minPoolTvlUsd: { type: "number", default: 50000 },
            requireMintRevoked: { type: "boolean", default: true },
            requireFreezeRevoked: { type: "boolean", default: false },
            minSells24h: { type: "integer", default: 5 },
          },
        },
      },
    },
  },
  {
    name: "build_devnet_guardrail_receipt",
    description:
      "Build an unsigned Base64 Solana Devnet legacy transaction invoking SPL Memo v2 to record a tamper-evident QuoteGuard compliance receipt on-chain.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["payerPubkey", "verdict", "symbol", "amountUsd", "decisionDigest"],
      properties: {
        payerPubkey: {
          type: "string",
          description: "Valid 32-byte Base58 Solana fee-payer public key.",
        },
        verdict: {
          type: "string",
          enum: ["ALLOW", "WARN", "BLOCK"],
        },
        symbol: {
          type: "string",
        },
        amountUsd: {
          type: "number",
        },
        quoteDivergencePct: {
          type: "number",
          default: 0,
        },
        priceImpactPct: {
          type: "number",
          default: 0,
        },
        decisionDigest: {
          type: "string",
          description: "SHA-256 hex digest from evaluate_agent_swap.",
        },
      },
    },
  },
];

export class QuoteGuardMcpServer {
  constructor({ cgClient, solanaClient }) {
    this.cgClient = cgClient;
    this.solanaClient = solanaClient;
  }

  async executeTool(name, args = {}) {
    switch (name) {
      case "evaluate_agent_swap": {
        return evaluateAgentSwap({
          cgClient: this.cgClient,
          solanaClient: this.solanaClient,
          input: args,
        });
      }
      case "run_due_diligence_memo": {
        const res = await evaluateAgentSwap({
          cgClient: this.cgClient,
          solanaClient: this.solanaClient,
          input: {
            tokenQueryOrMint: args.tokenQueryOrMint,
            amountUsd: args.amountUsd ?? 1000,
            side: "BUY",
            simulatedQuoteBpsOffset: 0,
          },
        });
        return {
          token: res.token,
          verdict: res.verdict,
          reasonCodes: res.reasonCodes,
          decisionId: res.decisionId,
          decisionDigest: res.decisionDigest,
          dueDiligenceMemo: res.dueDiligenceMemo,
          evidence: res.evidence,
          dataSources: res.dataSources,
        };
      }
      case "screen_agent_watchlist": {
        const watchlistRes = await this.cgClient.getWatchlistPools();
        const mints = watchlistRes.pools.map((p) => p.baseMint).filter(Boolean);
        const mintAuditRes = await this.solanaClient.auditMints(mints);
        const screened = screenWatchlist(
          watchlistRes.pools,
          mintAuditRes.audits,
          args.policy || {},
          { amountUsd: args.amountUsd ?? 1000 }
        );
        return {
          ...screened,
          dataSources: {
            coingecko: watchlistRes.dataSource,
            solanaMainnet: mintAuditRes.dataSource,
          },
          mainnetSlot: mintAuditRes.slot,
        };
      }
      case "build_devnet_guardrail_receipt": {
        return this.solanaClient.buildDevnetMemoReceipt(args);
      }
      default:
        return null;
    }
  }

  async handleSingleMessage(msg) {
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      return {
        jsonrpc: "2.0",
        id: msg?.id ?? null,
        error: { code: -32600, message: "Invalid JSON-RPC 2.0 Request" },
      };
    }

    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    if (method === "notifications/initialized" || method.startsWith("notifications/")) {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: "quoteguard-mcp",
            version: "1.0.0",
            vendor: "AlphaRail Studio",
          },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const toolArgs = params?.arguments ?? {};
      if (!toolName || !MCP_TOOLS.some((t) => t.name === toolName)) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32602,
            message: `Unknown tool: ${String(toolName || "")}`,
          },
        };
      }

      try {
        const result = await this.executeTool(toolName, toolArgs);
        if (isNotification) return null;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(result, null, 2),
              },
            ],
            structuredContent: result,
            isError: false,
          },
        };
      } catch (err) {
        if (isNotification) return null;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  error: err.message,
                  code: err instanceof InvalidPubkeyError ? "INVALID_PUBKEY" : "TOOL_EXECUTION_ERROR",
                }),
              },
            ],
            isError: true,
          },
        };
      }
    }

    if (isNotification) return null;
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  async handleMessage(payload) {
    if (Array.isArray(payload)) {
      const responses = await Promise.all(payload.map((m) => this.handleSingleMessage(m)));
      const nonNull = responses.filter((r) => r !== null);
      return nonNull.length ? nonNull : null;
    }
    return this.handleSingleMessage(payload);
  }
}
