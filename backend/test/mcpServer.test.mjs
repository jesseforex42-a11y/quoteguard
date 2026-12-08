import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MCP_PROTOCOL_VERSION,
  MCP_TOOLS,
  QuoteGuardMcpServer,
} from "../src/mcpServer.mjs";
import { InvalidPubkeyError, encodeLegacyMemoTransaction } from "../src/solanaOnChain.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MCP_CLI_PATH = path.resolve(__dirname, "../src/mcpCli.mjs");

function makeMockClients() {
  const bonkMint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const cgClient = {
    async resolveToken(query) {
      return {
        mint: bonkMint,
        symbol: query.toUpperCase() === "SOL" ? "SOL" : "BONK",
        name: "Bonk",
        bestPool: {
          poolAddress: "5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9",
          name: "Bonk / SOL",
          dexName: "Raydium",
          baseMint: bonkMint,
          baseSymbol: "BONK",
          baseName: "Bonk",
          baseDecimals: 5,
          poolPriceUsd: 0.00002,
          reserveUsd: 1_500_000,
          volume24hUsd: 600_000,
          buys24h: 900,
          sells24h: 850,
          metadataSanitized: false,
        },
        topPools: [],
        cgTokenPriceUsd: 0.0000201,
        poolEndpoint: "https://api.geckoterminal.com/api/v2/networks/solana/tokens/BONK/pools",
        simpleEndpoint: "https://api.coingecko.com/api/v3/simple/token_price/solana",
        poolDataSource: "live",
        simpleDataSource: "live",
      };
    },
    async getWatchlistPools() {
      return {
        dataSource: "live",
        pools: [
          {
            poolAddress: "5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9",
            name: "Bonk / SOL",
            dexName: "Raydium",
            baseMint: bonkMint,
            baseSymbol: "BONK",
            baseName: "Bonk",
            poolPriceUsd: 0.00002,
            reserveUsd: 1_500_000,
            volume24hUsd: 600_000,
            buys24h: 900,
            sells24h: 850,
            dataSource: "live",
          },
        ],
      };
    },
  };

  const solanaClient = {
    async auditMint(mint) {
      return {
        mint,
        found: true,
        mintAuthorityOption: 0,
        mintAuthorityActive: false,
        freezeAuthorityOption: 0,
        freezeAuthorityActive: false,
        decimals: 5,
        slot: 478964650,
        dataSource: "live",
      };
    },
    async auditMints(mints) {
      const audits = {};
      for (const m of mints) {
        audits[m] = await this.auditMint(m);
      }
      return { audits, slot: 478964650, dataSource: "live" };
    },
    async buildDevnetMemoReceipt(args) {
      const recentBlockhash = "61VGvT2pCTzmeQbRsgqgJebkRXveqdfL7S1X4fuJrQkT";
      const memoText = `QuoteGuard|${args.verdict}|${args.symbol}|USD:${Number(args.amountUsd).toFixed(2)}|DIV:0.00%|IMP:0.07%|SHA:${args.decisionDigest.slice(0, 8)}|CG`;
      const enc = encodeLegacyMemoTransaction({
        payerPubkey: args.payerPubkey,
        recentBlockhash,
        memoText,
      });
      return {
        network: "devnet",
        payerPubkey: args.payerPubkey,
        recentBlockhash,
        memoText,
        ...enc,
      };
    },
  };

  return { cgClient, solanaClient };
}

test("MCP initialize returns protocolVersion 2024-11-05 and AlphaRail Studio vendor", async () => {
  const server = new QuoteGuardMcpServer(makeMockClients());
  const res = await server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: MCP_PROTOCOL_VERSION },
  });
  assert.equal(res.jsonrpc, "2.0");
  assert.equal(res.id, 1);
  assert.equal(res.result.protocolVersion, MCP_PROTOCOL_VERSION);
  assert.equal(res.result.serverInfo.vendor, "AlphaRail Studio");
});

test("MCP notifications/initialized returns null", async () => {
  const server = new QuoteGuardMcpServer(makeMockClients());
  const res = await server.handleMessage({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  assert.equal(res, null);
});

test("MCP tools/list returns all 4 tools with valid inputSchema", async () => {
  const server = new QuoteGuardMcpServer(makeMockClients());
  const res = await server.handleMessage({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
  });
  assert.equal(res.result.tools.length, 4);
  const names = res.result.tools.map((t) => t.name);
  assert.deepEqual(names, [
    "evaluate_agent_swap",
    "run_due_diligence_memo",
    "screen_agent_watchlist",
    "build_devnet_guardrail_receipt",
  ]);
  for (const tool of MCP_TOOLS) {
    assert.equal(tool.inputSchema.type, "object");
  }
});

test("MCP tools/call executes evaluate_agent_swap cleanly", async () => {
  const server = new QuoteGuardMcpServer(makeMockClients());
  const res = await server.handleMessage({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "evaluate_agent_swap",
      arguments: { tokenQueryOrMint: "BONK", amountUsd: 500, simulatedQuoteBpsOffset: 800 },
    },
  });
  assert.equal(res.result.isError, false);
  assert.equal(res.result.structuredContent.verdict, "BLOCK");
  assert.ok(res.result.structuredContent.reasonCodes.includes("QUOTE_DIVERGENCE_EXCEEDED"));
});

test("MCP tools/call executes run_due_diligence_memo cleanly", async () => {
  const server = new QuoteGuardMcpServer(makeMockClients());
  const res = await server.handleMessage({
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: {
      name: "run_due_diligence_memo",
      arguments: { tokenQueryOrMint: "BONK", amountUsd: 1000 },
    },
  });
  assert.equal(res.result.isError, false);
  assert.ok(res.result.structuredContent.dueDiligenceMemo.includes("[src:CG:onchain-pool]"));
  assert.ok(res.result.structuredContent.dueDiligenceMemo.includes("[src:SOL:slot-478964650]"));
});

test("MCP tools/call executes screen_agent_watchlist cleanly", async () => {
  const server = new QuoteGuardMcpServer(makeMockClients());
  const res = await server.handleMessage({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: {
      name: "screen_agent_watchlist",
      arguments: { amountUsd: 1000 },
    },
  });
  assert.equal(res.result.isError, false);
  assert.equal(res.result.structuredContent.summary.totalPools, 1);
  assert.equal(res.result.structuredContent.summary.allowCount, 1);
});

test("MCP tools/call executes build_devnet_guardrail_receipt and flags invalid pubkey", async () => {
  const server = new QuoteGuardMcpServer(makeMockClients());
  const okRes = await server.handleMessage({
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: {
      name: "build_devnet_guardrail_receipt",
      arguments: {
        payerPubkey: "11111111111111111111111111111111",
        verdict: "ALLOW",
        symbol: "BONK",
        amountUsd: 500,
        decisionDigest: "abcdef0123456789",
      },
    },
  });
  assert.equal(okRes.result.isError, false);
  assert.ok(okRes.result.structuredContent.transactionBase64.length > 80);

  const badRes = await server.handleMessage({
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: {
      name: "build_devnet_guardrail_receipt",
      arguments: {
        payerPubkey: "bad-key",
        verdict: "ALLOW",
        symbol: "BONK",
        amountUsd: 500,
        decisionDigest: "abcdef01",
      },
    },
  });
  assert.equal(badRes.result.isError, true);
  assert.ok(badRes.result.content[0].text.includes("INVALID_PUBKEY"));
});

test("MCP unknown tool & unknown method return JSON-RPC -32602 and -32601 errors", async () => {
  const server = new QuoteGuardMcpServer(makeMockClients());
  const unknownTool = await server.handleMessage({
    jsonrpc: "2.0",
    id: 8,
    method: "tools/call",
    params: { name: "nonexistent_tool", arguments: {} },
  });
  assert.equal(unknownTool.error.code, -32602);

  const unknownMethod = await server.handleMessage({
    jsonrpc: "2.0",
    id: 9,
    method: "resources/list",
  });
  assert.equal(unknownMethod.error.code, -32601);
});

test("MCP handles JSON-RPC batch requests skipping notifications", async () => {
  const server = new QuoteGuardMcpServer(makeMockClients());
  const batchRes = await server.handleMessage([
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 10, method: "ping" },
    { jsonrpc: "2.0", id: 11, method: "tools/list" },
  ]);
  assert.equal(batchRes.length, 2);
  assert.equal(batchRes[0].id, 10);
  assert.equal(batchRes[1].id, 11);
  assert.equal(batchRes[1].result.tools.length, 4);
});

test("MCP stdio CLI subprocess roundtrip (initialize -> tools/list -> tools/call)", async () => {
  const child = spawn(process.execPath, [MCP_CLI_PATH], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  const lines = [];
  let stderrText = "";
  child.stderr.on("data", (d) => {
    stderrText += d.toString();
  });

  const done = new Promise((resolve, reject) => {
    let buffer = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`stdio MCP timed out. stderr=${stderrText}`));
    }, 15_000);

    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const parts = buffer.split("\n");
      buffer = parts.pop() || "";
      for (const p of parts) {
        if (!p.trim()) continue;
        lines.push(JSON.parse(p));
        if (lines.length === 3) {
          clearTimeout(timeout);
          child.stdin.end();
          resolve();
        }
      }
    });
    child.on("error", reject);
  });

  child.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: MCP_PROTOCOL_VERSION } })}\n`
  );
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`
  );
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`
  );
  child.stdin.write(
    `${JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "evaluate_agent_swap", arguments: { tokenQueryOrMint: "BONK", amountUsd: 250, simulatedQuoteBpsOffset: 0 } },
    })}\n`
  );

  await done;
  assert.equal(lines[0].id, 1);
  assert.equal(lines[0].result.protocolVersion, MCP_PROTOCOL_VERSION);
  assert.equal(lines[1].id, 2);
  assert.equal(lines[1].result.tools.length, 4);
  assert.equal(lines[2].id, 3);
  assert.equal(lines[2].result.isError, false);
  assert.equal(lines[2].result.structuredContent.token.symbol.toUpperCase(), "BONK");
  assert.ok(["ALLOW", "WARN", "BLOCK"].includes(lines[2].result.structuredContent.verdict));
});
