# QuoteGuard — Autonomous Solana Swap Pre-Flight Guardrail Agent & MCP Server

> **Stop autonomous Solana agents from signing poisoned swap quotes.**  
> A grounded, zero-hallucination **Solana swap pre-flight guardrail agent and JSON-RPC 2.0 MCP server** (`stdio` + HTTP `POST /mcp`) that compares every proposed agent trade against live **CoinGecko On-Chain + Simple Price** benchmarks, constant-product AMM slippage math, and **Solana Mainnet 82-byte SPL Token / Token-2022 Mint & Freeze Authority** checks — returning deterministic **`ALLOW` / `WARN` / `BLOCK`** verdicts with traceable `[src:...]` citations and **Solana Devnet SPL Memo v2** compliance receipts.

**Long Tail Solana Hackathon — Track 5: AI Agents (CoinGecko × Superteam)**

---

## Judge-Ready Live Proof Table

| Deliverable | Live Proof Link / Verification |
|---|---|
| **Live Agent Ops & MCP Console (GitHub Pages)** | https://jesseforex42-a11y.github.io/quoteguard/ |
| **Live Cloud Run Health (`us-west1`)** | https://quoteguard-api-814530091538.us-west1.run.app/health |
| **Live Judge Trace (CoinGecko + Mainnet SPL + Devnet + MCP)** | https://quoteguard-api-814530091538.us-west1.run.app/api/judge-trace |
| **Live Autonomous Watchdog Feed (`40` Solana Pools)** | https://quoteguard-api-814530091538.us-west1.run.app/api/watchlist?amountUsd=1000 |
| **Live Grounded Due-Diligence Memo (`SOL`)** | https://quoteguard-api-814530091538.us-west1.run.app/api/memo/SOL |
| **Live JSON-RPC 2.0 MCP Endpoint (`4` Tools)** | `POST https://quoteguard-api-814530091538.us-west1.run.app/mcp` (`protocolVersion: "2024-11-05"`) |
| **1080p Narrated Live Walkthrough Video** | **YouTube HD:** https://youtu.be/QK0TLbwl0_g · [`docs/quoteguard_demo_1080p.mp4`](docs/quoteguard_demo_1080p.mp4) ([Direct Pages Stream](https://jesseforex42-a11y.github.io/quoteguard/quoteguard_demo_1080p.mp4)) |
| **Automated Adversarial & MCP Test Suite (`node --test`)** | **39 / 39 PASS** (`10` adversarial swap attacks, `stdio` + HTTP MCP roundtrips, live Mainnet USDC/BONK SPL decode, live Devnet SPL Memo v2) |

---

## Product Screenshots (Real Live Captures)

### 1. Pre-Flight Guardrail & Red-Team MEV Attack Simulator (`1440×900`)
Injecting a `+800 bps` MEV sandwich quote on `BONK` triggers an instant **`BLOCK · QUOTE_DIVERGENCE_EXCEEDED`** stamp (`8.00%` vs `2.50%` policy max), deterministic SHA-256 `decisionDigest`, 6 deterministic rule checks, and a zero-hallucination `evidence[]` citation table linking every figure to CoinGecko and Solana Mainnet slot `478966704`.

![QuoteGuard Red-Team Pre-Flight Simulator](docs/screenshots/01_agent_console_allow_block.png)

### 2. Autonomous 40-Pool Watchdog Feed & Live JSON-RPC 2.0 MCP Playground (`1440×900`)
Live autonomous screening across 40 trending/new Solana pools (mechanically blocking `82.5%` / `33 of 40` unsafe pools) paired with an interactive `POST /mcp` JSON-RPC 2.0 playground and copy-ready Claude Desktop / Cursor / Antigravity `stdio` config.

![QuoteGuard Watchdog Feed and MCP Playground](docs/screenshots/02_watchdog_and_mcp_rpc.png)

### 3. Mobile Operational Console (`375×812`)
Zero horizontal overflow (`375 === 375`), above-the-fold `Data powered by CoinGecko API` badge, and clean control-plane telemetry cards.

![QuoteGuard Mobile Console](docs/screenshots/03_mobile_agent_console.png)

---

## Why QuoteGuard Exists (Zero-Hallucination Agent Safety)

Autonomous Solana agents executing swaps via LLM tool calls face a brutal failure mode: DEX routers can return MEV-sandwiched quotes, thin pools suffer severe AMM price impact, honeypots block sells, and tokens with active Mint/Freeze authorities carry hidden issuer risk — while LLMs routinely hallucinate or round away critical numbers.

**QuoteGuard acts as a deterministic pre-flight circuit breaker before any wallet signs:**
1. **5 Hard Guardrail Rules (`ALLOW` / `WARN` / `BLOCK`):**
   - `QUOTE_DIVERGENCE_EXCEEDED` — blocks any swap quote deviating beyond policy max (e.g. `> 2.5%`) from live CoinGecko reference pricing.
   - `AMM_SLIPPAGE_EXCEEDED` — blocks oversized trades whose constant-product price impact exceeds policy max (`> 2.0%`).
   - `POOL_TVL_BELOW_POLICY` — blocks illiquid pools below minimum backing cash (`< $50,000`).
   - `HONEYPOT_ZERO_SELLS` — blocks one-way buy-only traps (`buys24h >= 5 && sells24h === 0`).
   - `ACTIVE_MINT_AUTHORITY` / `ACTIVE_FREEZE_AUTHORITY` — decoded directly from live 82-byte Solana Mainnet SPL Mint accounts (`BLOCK` under strict policy, `WARN` under relaxed policy).
2. **100% Grounded Citations (`evidence[]` + Inline-Cited Memos):** Every single numeric figure in `dueDiligenceMemo` carries an inline `[src:CG:...]` / `[src:SOL:slot-...]` / `[src:AMM:cp-formula]` tag traceable to `evidence[]` (enforced by automated tests!).
3. **Dual-Transport MCP Server (`stdio` + `POST /mcp`):** Exposes 4 tools (`evaluate_agent_swap`, `run_due_diligence_memo`, `screen_agent_watchlist`, `build_devnet_guardrail_receipt`) directly to Claude Desktop, Cursor, Antigravity, or Solana Agent Kit.

---

## System Architecture

```mermaid
flowchart LR
    A["AI Trading Agents\n(Claude / Cursor / Solana Agent Kit\nvia stdio MCP or POST /mcp)"] -->|"JSON-RPC 2.0\ntools/list · tools/call"| API["QuoteGuard Cloud Run API\n(Node 22, us-west1, $0 Always-Free)"]
    UI["Agent Ops & Red-Team Console\n(GitHub Pages — Static HTML/CSS/JS)"] -->|"POST /api/evaluate-swap\nGET /api/watchlist\nPOST /mcp"| API
    API -->|"60s SWR Cache +\n429 Fallback + BiDi Sanitizer"| CG["CoinGecko API\n(On-Chain Pools + Simple Token Price)"]
    API -->|"getMultipleAccounts\n82B SPL Mint Byte Decoder"| SOLM["Solana Mainnet RPC\n(Mint & Freeze Authority Options)"]
    API -->|"getLatestBlockhash +\nSPL Memo v2 Base64 Tx"| SOLD["Solana Devnet RPC\n(Agent Compliance Receipt)"]
```

---

## How CoinGecko API is Used

All CoinGecko requests execute server-side in [`backend/src/coingecko.mjs`](backend/src/coingecko.mjs) — **zero API keys ever touch browser code**:

- **Endpoints Integrated:**
  - `GET /networks/solana/tokens/{mint}/pools`, `/search/pools?network=solana`, `/networks/solana/trending_pools`, and `/networks/solana/new_pools` — supplies live DEX pool prices, TVL depth, 24h volume, and 24h buy/sell transaction counts.
  - `GET /api/v3/simple/token_price/solana?contract_addresses={mint}&vs_currencies=usd` — cross-checks DEX pool quotes against CoinGecko's independent spot reference price to detect poisoned or stale pool quotes.
- **Production Resilience:** Dual-mode (`COINGECKO_API_KEY` Pro/Demo or public On-Chain + Simple Price), 60-second SWR cache with in-flight request deduplication, 429 stale fallback + live-captured `market-snapshot.json`, Unicode BiDi spoof sanitizer ([`backend/src/sanitize.mjs`](backend/src/sanitize.mjs)), and live telemetry at [`/api/judge-trace`](https://quoteguard-api-814530091538.us-west1.run.app/api/judge-trace).

---

## How Solana is Used

1. **Live Solana Mainnet SPL Token / Token-2022 Mint Decoding ([`backend/src/solanaOnChain.mjs`](backend/src/solanaOnChain.mjs)):**
   - Queries `getMultipleAccounts` (`base64`) on `https://api.mainnet-beta.solana.com` and parses raw 82-byte Mint accounts (`mintAuthorityOption@0`, `decimals@44`, `freezeAuthorityOption@46`) with 10-min caching, verified live against `USDC` (`1/1` active) and `BONK` (`0/0` revoked).
2. **Solana Devnet Agent Compliance Receipts (`SPL Memo v2`):**
   - `POST /api/solana/attest-decision` (and MCP tool `build_devnet_guardrail_receipt`) validates Base58 pubkeys, fetches a fresh Devnet blockhash, and compiles a Base64 legacy transaction invoking **`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`** recording `QuoteGuard|<ALLOW|WARN|BLOCK>|<symbol>|USD:<amt>|DIV:<pct>%|IMP:<pct>%|SHA:<hash8>|CG` for immutable on-chain agent auditability.

---

## How to Run & Connect via MCP

### 1. Run Full 39-Test Adversarial & MCP Suite (Node 22+)
```bash
npm test
```

### 2. Connect QuoteGuard via `stdio` MCP (Claude Desktop / Cursor / Antigravity)
See [`mcp-config.example.json`](mcp-config.example.json):
```json
{
  "mcpServers": {
    "quoteguard": {
      "command": "node",
      "args": ["backend/src/mcpCli.mjs"]
    }
  }
}
```

### 3. Test Live Cloud Run HTTP MCP & Pre-Flight Endpoints
```bash
# List all 4 MCP tools over live JSON-RPC 2.0
curl -sS -X POST https://quoteguard-api-814530091538.us-west1.run.app/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'

# Simulate +800 bps MEV sandwich attack on BONK (mechanically BLOCKED)
curl -sS -X POST https://quoteguard-api-814530091538.us-west1.run.app/api/evaluate-swap \
  -H "Content-Type: application/json" \
  -d '{"tokenQueryOrMint":"BONK","amountUsd":500,"simulatedQuoteBpsOffset":800}'
```

---

## Honest Scope & Residual Limitations

- **Pre-Flight Advisory & Circuit Breaker:** `QuoteGuard` evaluates swap quotes, pool depth, and on-chain SPL Mint state prior to signing and emits Devnet SPL Memo v2 compliance receipts; it does not custody private keys or broadcast mainnet token swaps.
- **Constant-Product Impact Approximation:** AMM price impact uses `x · y = k` reserve math as a conservative pre-flight bound; concentrated-liquidity pools (CLMM/DLMM) can experience nonlinear slippage across tick boundaries.
- **Public CoinGecko Rate Limits:** Without `COINGECKO_API_KEY`, upstream rate limits trigger our 60s SWR cache or captured fallback snapshot, transparently labeled in every `dataSources` field and `/api/judge-trace`.

---

**Built by AlphaRail Studio** · Data powered by [CoinGecko API](https://www.coingecko.com) · MIT License
