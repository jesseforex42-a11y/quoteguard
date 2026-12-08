import test from "node:test";
import assert from "node:assert/strict";
import { CoinGeckoClient, CORE_SOLANA_MINTS } from "../src/coingecko.mjs";
import {
  InvalidPubkeyError,
  SPL_MEMO_V2_PROGRAM_ID,
  SolanaOnChainClient,
  assertValidSolanaPubkey,
  base58Decode,
  base58Encode,
  decodeSplMintBuffer,
} from "../src/solanaOnChain.mjs";
import { createQuoteGuardApp } from "../src/server.mjs";

test("Base58 encode/decode roundtrip and strict pubkey validation", () => {
  const decoded = assertValidSolanaPubkey(CORE_SOLANA_MINTS.BONK);
  assert.equal(decoded.length, 32);
  assert.equal(base58Encode(decoded), CORE_SOLANA_MINTS.BONK);

  const systemProgram = "11111111111111111111111111111111";
  const sysBytes = assertValidSolanaPubkey(systemProgram);
  assert.equal(sysBytes.length, 32);
  assert.ok(sysBytes.every((b) => b === 0));
  assert.equal(base58Encode(sysBytes), systemProgram);

  assert.throws(() => assertValidSolanaPubkey("not-a-valid-pubkey"), InvalidPubkeyError);
  assert.throws(() => assertValidSolanaPubkey("0OIl"), InvalidPubkeyError);
  assert.throws(() => assertValidSolanaPubkey("1111"), InvalidPubkeyError);
});

test("decodeSplMintBuffer decodes 82-byte active & revoked SPL Mint accounts", () => {
  const buf = Buffer.alloc(82, 0);
  buf.writeUInt32LE(1, 0);
  Buffer.from(base58Decode(CORE_SOLANA_MINTS.USDC)).copy(buf, 4);
  buf.writeBigUInt64LE(1000000n, 36);
  buf.writeUInt8(6, 44);
  buf.writeUInt8(1, 45);
  buf.writeUInt32LE(0, 46);

  const decoded = decodeSplMintBuffer(buf);
  assert.equal(decoded.mintAuthorityOption, 1);
  assert.equal(decoded.mintAuthorityActive, true);
  assert.equal(decoded.mintAuthority, CORE_SOLANA_MINTS.USDC);
  assert.equal(decoded.decimals, 6);
  assert.equal(decoded.freezeAuthorityOption, 0);
  assert.equal(decoded.freezeAuthorityActive, false);
});

test("CoinGecko SWR cache returns live -> cached-swr -> 429 snapshot fallback cleanly", async () => {
  let callCount = 0;
  let should429 = false;
  const mockFetch = async () => {
    callCount += 1;
    if (should429) {
      return new Response(JSON.stringify({ status: { error_code: 429 } }), { status: 429 });
    }
    return new Response(
      JSON.stringify({
        [CORE_SOLANA_MINTS.BONK]: {
          usd: 0.0000195,
          usd_24h_change: 1.5,
          usd_24h_vol: 12000000,
        },
      }),
      { status: 200 }
    );
  };

  const cg = new CoinGeckoClient({ fetchImpl: mockFetch, cacheTtlMs: 50 });
  const first = await cg.getSimpleTokenPrice(CORE_SOLANA_MINTS.BONK);
  assert.equal(first.dataSource, "live");
  assert.equal(first.cgTokenPriceUsd, 0.0000195);

  const second = await cg.getSimpleTokenPrice(CORE_SOLANA_MINTS.BONK);
  assert.equal(second.dataSource, "cached-swr");
  assert.equal(callCount, 1);

  await new Promise((r) => setTimeout(r, 70));
  should429 = true;
  const third = await cg.getSimpleTokenPrice(CORE_SOLANA_MINTS.BONK);
  assert.equal(third.dataSource, "cached-swr");
  assert.equal(cg.getTelemetry().rateLimitHits429, 1);

  const coldCg = new CoinGeckoClient({
    fetchImpl: async () => new Response("rate limit", { status: 429 }),
  });
  const snapRes = await coldCg.getSimpleTokenPrice(CORE_SOLANA_MINTS.BONK);
  assert.equal(snapRes.dataSource, "captured-snapshot");
  assert.ok(snapRes.cgTokenPriceUsd > 0);
});

test("Live Solana Mainnet SPL Mint decode verifies USDC (1/1) and BONK (0/0)", async () => {
  const sol = new SolanaOnChainClient();
  const { audits, slot, dataSource } = await sol.auditMints([
    CORE_SOLANA_MINTS.USDC,
    CORE_SOLANA_MINTS.BONK,
  ]);

  assert.equal(dataSource, "live");
  assert.ok(slot > 0);

  assert.equal(audits[CORE_SOLANA_MINTS.USDC].mintAuthorityOption, 1);
  assert.equal(audits[CORE_SOLANA_MINTS.USDC].freezeAuthorityOption, 1);
  assert.equal(audits[CORE_SOLANA_MINTS.USDC].decimals, 6);

  assert.equal(audits[CORE_SOLANA_MINTS.BONK].mintAuthorityOption, 0);
  assert.equal(audits[CORE_SOLANA_MINTS.BONK].freezeAuthorityOption, 0);
  assert.equal(audits[CORE_SOLANA_MINTS.BONK].decimals, 5);
});

test("Live Solana Devnet SPL Memo v2 transaction encodes valid wire format", async () => {
  const sol = new SolanaOnChainClient();
  const receipt = await sol.buildDevnetMemoReceipt({
    payerPubkey: "11111111111111111111111111111111",
    verdict: "ALLOW",
    symbol: "BONK",
    amountUsd: 500,
    quoteDivergencePct: 0.12,
    priceImpactPct: 0.04,
    decisionDigest: "a1b2c3d4e5f60708",
  });

  assert.equal(receipt.network, "devnet");
  assert.equal(receipt.memoProgramId, SPL_MEMO_V2_PROGRAM_ID);
  assert.equal(
    receipt.memoText,
    "QuoteGuard|ALLOW|BONK|USD:500.00|DIV:0.12%|IMP:0.04%|SHA:a1b2c3d4|CG"
  );

  const wire = Buffer.from(receipt.transactionBase64, "base64");
  assert.equal(wire[0], 1);
  assert.ok(wire.subarray(1, 65).every((b) => b === 0));
  assert.ok(wire.includes(Buffer.from(base58Decode(SPL_MEMO_V2_PROGRAM_ID))));
  assert.ok(wire.includes(Buffer.from(receipt.memoText, "utf8")));
});

test("HTTP Server E2E suite", async (t) => {
  const { server } = createQuoteGuardApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  await t.test("GET /health returns 200 with CORS & AlphaRail Studio identity", async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.provider, "AlphaRail Studio");
    assert.equal(body.mcpTools, 4);
  });

  await t.test("GET /api/judge-trace returns CoinGecko, Mainnet slot, Devnet blockhash & 4 MCP tools", async () => {
    const res = await fetch(`${baseUrl}/api/judge-trace`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.mcp.toolCount, 4);
    assert.equal(body.solanaMainnet.probes.USDC.mintAuthorityOption, 1);
    assert.equal(body.solanaMainnet.probes.BONK.mintAuthorityOption, 0);
    assert.ok(body.solanaDevnet.blockhash);
  });

  await t.test("GET /api/watchlist returns screened Solana pools and aggregate rates", async () => {
    const res = await fetch(`${baseUrl}/api/watchlist?amountUsd=1000`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.summary.totalPools >= 10);
    assert.equal(
      body.summary.allowCount + body.summary.warnCount + body.summary.blockCount,
      body.summary.totalPools
    );
  });

  await t.test("POST /api/evaluate-swap clean BONK returns ALLOW and grounded evidence", async () => {
    const res = await fetch(`${baseUrl}/api/evaluate-swap`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        tokenQueryOrMint: "BONK",
        side: "BUY",
        amountUsd: 500,
        simulatedQuoteBpsOffset: 0,
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.verdict, "ALLOW");
    assert.ok(body.evidence.length >= 10);
    assert.match(body.decisionDigest, /^[0-9a-f]{64}$/);
  });

  await t.test("POST /api/evaluate-swap +800 bps MEV sandwich returns BLOCK QUOTE_DIVERGENCE_EXCEEDED", async () => {
    const res = await fetch(`${baseUrl}/api/evaluate-swap`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        tokenQueryOrMint: "BONK",
        side: "BUY",
        amountUsd: 500,
        simulatedQuoteBpsOffset: 800,
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.verdict, "BLOCK");
    assert.ok(body.reasonCodes.includes("QUOTE_DIVERGENCE_EXCEEDED"));
  });

  await t.test("GET /api/evaluate-swap query string mode blocks +800 bps", async () => {
    const res = await fetch(
      `${baseUrl}/api/evaluate-swap?token=BONK&amountUsd=500&quoteOffsetBps=800`
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.verdict, "BLOCK");
  });

  await t.test("GET /api/memo/SOL returns grounded dueDiligenceMemo with inline [src:...] citations", async () => {
    const res = await fetch(`${baseUrl}/api/memo/SOL`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.dueDiligenceMemo.includes("[src:CG:onchain-pool]"));
    assert.ok(body.dueDiligenceMemo.includes("[src:AMM:cp-formula]"));
  });

  await t.test("POST /api/solana/attest-decision returns 200 on valid pubkey and 400 on invalid pubkey", async () => {
    const ok = await fetch(`${baseUrl}/api/solana/attest-decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        payerPubkey: "11111111111111111111111111111111",
        verdict: "ALLOW",
        symbol: "BONK",
        amountUsd: 500,
        quoteDivergencePct: 0,
        priceImpactPct: 0.04,
        decisionDigest: "a1b2c3d4e5f60708",
      }),
    });
    assert.equal(ok.status, 200);
    const okBody = await ok.json();
    assert.ok(okBody.transactionBase64.length > 80);

    const bad = await fetch(`${baseUrl}/api/solana/attest-decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payerPubkey: "invalid-pubkey-xyz" }),
    });
    assert.equal(bad.status, 400);
  });

  await t.test("POST /mcp handles tools/list and tools/call over HTTP", async () => {
    const listRes = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 100, method: "tools/list" }),
    });
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.result.tools.length, 4);

    const callRes = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 101,
        method: "tools/call",
        params: {
          name: "evaluate_agent_swap",
          arguments: { tokenQueryOrMint: "BONK", amountUsd: 500, simulatedQuoteBpsOffset: 800 },
        },
      }),
    });
    assert.equal(callRes.status, 200);
    const callBody = await callRes.json();
    assert.equal(callBody.result.structuredContent.verdict, "BLOCK");
  });
});
