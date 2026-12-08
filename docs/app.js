(() => {
  const CFG = window.QUOTEGUARD_CONFIG;
  const API = CFG.apiBaseUrl.replace(/\/+$/, "");

  const state = {
    side: "BUY",
    currentDecision: null,
    watchlistRows: [],
    watchlistFilter: "ALL",
    lastMcpJson: "",
  };

  // DOM Elements
  const el = {
    mobileMenuBtn: document.getElementById("mobileMenuBtn"),
    mobileNavDrawer: document.getElementById("mobileNavDrawer"),
    headerTelemetryText: document.getElementById("headerTelemetryText"),
    heroApiHost: document.getElementById("heroApiHost"),
    heroMainnetSlot: document.getElementById("heroMainnetSlot"),
    heroDevnetSlot: document.getElementById("heroDevnetSlot"),
    heroCgMode: document.getElementById("heroCgMode"),

    kpiTotalPools: document.getElementById("kpiTotalPools"),
    kpiTotalPoolsSub: document.getElementById("kpiTotalPoolsSub"),
    kpiBlockedRate: document.getElementById("kpiBlockedRate"),
    kpiBlockedCount: document.getElementById("kpiBlockedCount"),
    kpiAllowRate: document.getElementById("kpiAllowRate"),
    kpiAllowCount: document.getElementById("kpiAllowCount"),
    kpiMcpTools: document.getElementById("kpiMcpTools"),
    kpiMcpTransports: document.getElementById("kpiMcpTransports"),

    simForm: document.getElementById("simForm"),
    simLatencyChip: document.getElementById("simLatencyChip"),
    tokenInput: document.getElementById("tokenInput"),
    amountInput: document.getElementById("amountInput"),
    bpsOffsetInput: document.getElementById("bpsOffsetInput"),
    maxDivInput: document.getElementById("maxDivInput"),
    maxSlipInput: document.getElementById("maxSlipInput"),
    minTvlInput: document.getElementById("minTvlInput"),
    requireMintRevokedInput: document.getElementById("requireMintRevokedInput"),
    sideBuyBtn: document.getElementById("sideBuyBtn"),
    sideSellBtn: document.getElementById("sideSellBtn"),
    runPreflightBtn: document.getElementById("runPreflightBtn"),

    verdictBanner: document.getElementById("verdictBanner"),
    verdictStamp: document.getElementById("verdictStamp"),
    decisionTokenSummary: document.getElementById("decisionTokenSummary"),
    reasonCodesRow: document.getElementById("reasonCodesRow"),
    decisionIdVal: document.getElementById("decisionIdVal"),
    decisionDigestVal: document.getElementById("decisionDigestVal"),
    decisionDexSlotVal: document.getElementById("decisionDexSlotVal"),
    metricRefPrice: document.getElementById("metricRefPrice"),
    metricQuotedPrice: document.getElementById("metricQuotedPrice"),
    metricDivergence: document.getElementById("metricDivergence"),
    metricImpact: document.getElementById("metricImpact"),
    metricTvl: document.getElementById("metricTvl"),
    rulesPassedCount: document.getElementById("rulesPassedCount"),
    rulesList: document.getElementById("rulesList"),
    evidenceTableBody: document.getElementById("evidenceTableBody"),
    dueDiligenceMemoPre: document.getElementById("dueDiligenceMemoPre"),
    copyMemoBtn: document.getElementById("copyMemoBtn"),

    watchdogTableBody: document.getElementById("watchdogTableBody"),
    refreshWatchlistBtn: document.getElementById("refreshWatchlistBtn"),
    countAll: document.getElementById("countAll"),
    countBlock: document.getElementById("countBlock"),
    countAllow: document.getElementById("countAllow"),

    mcpRequestLabel: document.getElementById("mcpRequestLabel"),
    mcpRequestPre: document.getElementById("mcpRequestPre"),
    mcpResponseMeta: document.getElementById("mcpResponseMeta"),
    mcpResponsePre: document.getElementById("mcpResponsePre"),
    copyMcpResponseBtn: document.getElementById("copyMcpResponseBtn"),
    mcpConfigPre: document.getElementById("mcpConfigPre"),
    copyMcpConfigBtn: document.getElementById("copyMcpConfigBtn"),

    receiptMemoPreview: document.getElementById("receiptMemoPreview"),
    payerPubkeyInput: document.getElementById("payerPubkeyInput"),
    inspectBase64TxBtn: document.getElementById("inspectBase64TxBtn"),
    connectWalletTxBtn: document.getElementById("connectWalletTxBtn"),
    walletStatusNote: document.getElementById("walletStatusNote"),
    txByteLengthBadge: document.getElementById("txByteLengthBadge"),
    txInspectorPre: document.getElementById("txInspectorPre"),

    footerMainnetProbes: document.getElementById("footerMainnetProbes"),
    footerDevnetHash: document.getElementById("footerDevnetHash"),
    footerCgSwr: document.getElementById("footerCgSwr"),
    footerTestSuite: document.getElementById("footerTestSuite"),
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtUsd(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return "$0.00";
    if (Math.abs(num) > 0 && Math.abs(num) < 0.01) {
      return `$${num.toPrecision(4)}`;
    }
    return `$${num.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function fmtCompactUsd(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return "$0";
    if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(2)}M`;
    if (num >= 1_000) return `$${(num / 1_000).toFixed(1)}K`;
    return fmtUsd(num);
  }

  function fmtPct(val) {
    const num = Number(val);
    return Number.isFinite(num) ? `${num.toFixed(2)}%` : "0.00%";
  }

  async function apiJson(path, options = {}) {
    const res = await fetch(`${API}${path}`, options);
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function setCopyFeedback(button, labelAfter = "Copied ✓") {
    const prev = button.textContent;
    button.textContent = labelAfter;
    setTimeout(() => {
      button.textContent = prev;
    }, 1500);
  }

  async function copyText(text, button) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback(button);
    } catch {
      setCopyFeedback(button, "Copy manually");
    }
  }

  // Mobile Menu Drawer
  function initMobileMenu() {
    el.mobileMenuBtn.addEventListener("click", () => {
      const expanded = el.mobileMenuBtn.getAttribute("aria-expanded") === "true";
      el.mobileMenuBtn.setAttribute("aria-expanded", String(!expanded));
      el.mobileNavDrawer.hidden = expanded;
    });
    el.mobileNavDrawer.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", () => {
        el.mobileMenuBtn.setAttribute("aria-expanded", "false");
        el.mobileNavDrawer.hidden = true;
      });
    });
  }

  // Pill sync helpers
  function syncTokenPills(val) {
    const upper = String(val || "").trim().toUpperCase();
    document.querySelectorAll("#quickTokenPills .chip-btn").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.token === upper);
    });
  }

  function syncAmountPills(val) {
    const num = Number(val);
    document.querySelectorAll("#quickAmountPills .chip-btn").forEach((btn) => {
      btn.classList.toggle("is-active", Number(btn.dataset.amount) === num);
    });
  }

  function setSide(side) {
    state.side = side === "SELL" ? "SELL" : "BUY";
    el.sideBuyBtn.classList.toggle("is-active", state.side === "BUY");
    el.sideSellBtn.classList.toggle("is-active", state.side === "SELL");
  }

  // Render Section 1 Decision
  function renderDecision(decision) {
    state.currentDecision = decision;
    const verdict = decision.verdict || "ALLOW";
    const verdictLower = verdict.toLowerCase();

    el.verdictBanner.className = `verdict-banner verdict-${verdictLower}`;
    el.verdictStamp.textContent = verdict;
    el.decisionTokenSummary.textContent = `${decision.token?.symbol || "TOKEN"} · ${fmtUsd(decision.swap?.amountUsd)} ${decision.swap?.side || "BUY"}`;

    const codes = Array.isArray(decision.reasonCodes) ? decision.reasonCodes : [];
    if (codes.length === 0) {
      el.reasonCodesRow.innerHTML = `<span class="reason-pill reason-pass mono">ALL_POLICY_RULES_PASSED</span>`;
    } else {
      const cls = verdict === "WARN" ? "reason-warn" : "reason-block";
      el.reasonCodesRow.innerHTML = codes
        .map((c) => `<span class="reason-pill ${cls} mono">${escapeHtml(c)}</span>`)
        .join("");
    }

    el.decisionIdVal.textContent = decision.decisionId || "—";
    el.decisionDigestVal.textContent = decision.decisionDigest
      ? `${decision.decisionDigest.slice(0, 12)}…`
      : "—";
    const slotText = decision.onChainSecurity?.mainnetSlot
      ? `slot ${decision.onChainSecurity.mainnetSlot}`
      : "mainnet";
    el.decisionDexSlotVal.textContent = `${decision.pool?.dex || "Solana DEX"} · ${slotText}`;

    el.metricRefPrice.textContent = fmtUsd(decision.swap?.refPriceUsd);
    el.metricQuotedPrice.textContent = fmtUsd(decision.swap?.quotedPriceUsd);
    el.metricDivergence.textContent = fmtPct(decision.swap?.quoteDivergencePct);
    el.metricImpact.textContent = fmtPct(decision.swap?.priceImpactPct);
    el.metricTvl.textContent = fmtCompactUsd(decision.pool?.poolTvlUsd);

    const evals = Array.isArray(decision.ruleEvaluations) ? decision.ruleEvaluations : [];
    const passedCount = evals.filter((r) => r.passed).length;
    el.rulesPassedCount.textContent = `${passedCount} / ${evals.length} Passed`;

    el.rulesList.innerHTML = evals
      .map((rule) => {
        const sev = rule.severity || (rule.passed ? "PASS" : "BLOCK");
        const badgeCls =
          sev === "PASS" ? "badge-allow" : sev === "WARN" ? "badge-warn" : "badge-block";
        return `
          <div class="rule-row">
            <div class="rule-main">
              <span class="rule-id mono">${escapeHtml(rule.ruleId)}</span>
              <span class="rule-detail">${escapeHtml(rule.detail)}</span>
            </div>
            <span class="badge-status ${badgeCls}">${escapeHtml(sev)}</span>
          </div>
        `;
      })
      .join("");

    const evList = Array.isArray(decision.evidence) ? decision.evidence : [];
    el.evidenceTableBody.innerHTML = evList
      .map(
        (ev) => `
          <tr>
            <td class="mono">${escapeHtml(ev.claim)}</td>
            <td class="mono tabular"><strong>${escapeHtml(ev.formattedValue)}</strong></td>
            <td>
              <div class="ev-source-stack">
                <span class="source-tag">${escapeHtml(ev.sourceType)}</span>
                <span class="ev-citation-sub mono">${escapeHtml(ev.citationTag)}</span>
              </div>
            </td>
            <td class="mono">${escapeHtml(ev.endpointOrSlot)}</td>
          </tr>
        `
      )
      .join("");

    el.dueDiligenceMemoPre.textContent =
      decision.dueDiligenceMemo || decision.groundedMemo || "No memo generated.";

    // Sync Section 4 Compliance Memo String
    const sym = String(decision.token?.symbol || "SOL").toUpperCase();
    const amt = Number(decision.swap?.amountUsd ?? 500).toFixed(2);
    const div = Number(decision.swap?.quoteDivergencePct ?? 0).toFixed(2);
    const imp = Number(decision.swap?.priceImpactPct ?? 0).toFixed(2);
    const sha = String(decision.decisionDigest || "00000000").slice(0, 8);
    el.receiptMemoPreview.textContent = `QuoteGuard|${verdict}|${sym}|USD:${amt}|DIV:${div}%|IMP:${imp}%|SHA:${sha}|CG`;
  }

  async function runEvaluateSwap() {
    const payload = {
      tokenQueryOrMint: el.tokenInput.value.trim() || "BONK",
      side: state.side,
      amountUsd: Number(el.amountInput.value) || 500,
      simulatedQuoteBpsOffset: Number(el.bpsOffsetInput.value) || 0,
      policy: {
        maxQuoteDivergencePct: Number(el.maxDivInput.value),
        maxPriceImpactPct: Number(el.maxSlipInput.value),
        minPoolTvlUsd: Number(el.minTvlInput.value),
        requireMintRevoked: Boolean(el.requireMintRevokedInput.checked),
      },
    };

    el.simLatencyChip.textContent = "Evaluating…";
    el.runPreflightBtn.disabled = true;
    const t0 = performance.now();

    try {
      const decision = await apiJson("/api/evaluate-swap", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const elapsed = Math.round(performance.now() - t0);
      el.simLatencyChip.textContent = `Verified in ${elapsed} ms`;
      renderDecision(decision);
    } catch (err) {
      el.simLatencyChip.textContent = `Error: ${err.message}`;
    } finally {
      el.runPreflightBtn.disabled = false;
    }
  }

  function applyPreset(presetKey) {
    document.querySelectorAll(".preset-btn").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.preset === presetKey);
    });

    // Reset policy defaults first
    el.maxDivInput.value = CFG.defaultPolicy.maxQuoteDivergencePct;
    el.maxSlipInput.value = CFG.defaultPolicy.maxPriceImpactPct;
    el.minTvlInput.value = CFG.defaultPolicy.minPoolTvlUsd;
    el.requireMintRevokedInput.checked = true;
    setSide("BUY");

    if (presetKey === "clean") {
      el.tokenInput.value = "BONK";
      el.amountInput.value = 500;
      el.bpsOffsetInput.value = 0;
    } else if (presetKey === "sandwich") {
      el.tokenInput.value = "BONK";
      el.amountInput.value = 500;
      el.bpsOffsetInput.value = 800;
    } else if (presetKey === "whale") {
      el.tokenInput.value = "BONK";
      el.amountInput.value = 50000;
      el.bpsOffsetInput.value = 0;
    } else if (presetKey === "strict-mint") {
      el.tokenInput.value = "USDC";
      el.amountInput.value = 500;
      el.bpsOffsetInput.value = 0;
      el.requireMintRevokedInput.checked = true;
    }

    syncTokenPills(el.tokenInput.value);
    syncAmountPills(el.amountInput.value);
    runEvaluateSwap();
  }

  // Render Section 2 Watchdog
  function renderWatchlistRows() {
    const rows = state.watchlistRows.filter((row) => {
      if (state.watchlistFilter === "ALL") return true;
      return row.verdict === state.watchlistFilter;
    });

    if (rows.length === 0) {
      el.watchdogTableBody.innerHTML = `
        <tr><td colspan="8" class="empty-cell">No pools match filter ${escapeHtml(state.watchlistFilter)}.</td></tr>
      `;
      return;
    }

    el.watchdogTableBody.innerHTML = rows
      .map((r) => {
        const verdictCls =
          r.verdict === "ALLOW"
            ? "badge-allow"
            : r.verdict === "WARN"
              ? "badge-warn"
              : "badge-block";
        const mintBadge =
          r.mintAuthorityActive === false
            ? `<span class="badge-status badge-allow">REVOKED (0)</span>`
            : r.mintAuthorityActive === true
              ? `<span class="badge-status badge-block">ACTIVE (1)</span>`
              : `<span class="badge-status badge-warn">UNVERIFIED</span>`;
        const reasons = (r.reasonCodes || []).length
          ? r.reasonCodes
              .map((c) => `<span class="reason-pill reason-block mono">${escapeHtml(c)}</span>`)
              .join("")
          : `<span class="reason-pill reason-pass mono">ALL_PASSED</span>`;

        return `
          <tr>
            <td>
              <div class="pool-cell">
                <span class="pool-name">${escapeHtml(r.name || r.baseSymbol)}</span>
                <span class="pool-meta mono">${escapeHtml(r.dexName)} · ${escapeHtml(r.feedSource)}</span>
              </div>
            </td>
            <td><span class="badge-status ${verdictCls}">${escapeHtml(r.verdict)}</span></td>
            <td class="mono tabular">${escapeHtml(fmtCompactUsd(r.poolTvlUsd))}</td>
            <td class="mono tabular">${escapeHtml(fmtPct(r.priceImpactPct))}</td>
            <td class="mono tabular">${escapeHtml(r.sells24h)} / ${escapeHtml(r.buys24h)}</td>
            <td>${mintBadge}</td>
            <td><div class="reason-stack">${reasons}</div></td>
            <td>
              <button
                type="button"
                class="inspect-btn"
                data-inspect-mint="${escapeHtml(r.baseMint || r.baseSymbol)}"
                data-inspect-symbol="${escapeHtml(r.baseSymbol || "")}"
              >
                Inspect →
              </button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  async function loadWatchlist() {
    el.refreshWatchlistBtn.disabled = true;
    try {
      const data = await apiJson("/api/watchlist?amountUsd=1000");
      const summary = data.summary || {};
      state.watchlistRows = Array.isArray(data.results) ? data.results : [];

      el.kpiTotalPools.textContent = String(summary.totalPools ?? state.watchlistRows.length);
      el.kpiTotalPoolsSub.textContent = `Trending + New · Slot ${data.mainnetSlot || "—"}`;
      el.kpiBlockedRate.textContent = `${Number(summary.blockRatePct ?? 0).toFixed(1)}%`;
      el.kpiBlockedCount.textContent = `${summary.blockCount ?? 0} of ${summary.totalPools ?? 0} pools blocked ($1K probe)`;
      el.kpiAllowRate.textContent = `${Number(summary.allowRatePct ?? 0).toFixed(1)}%`;
      el.kpiAllowCount.textContent = `${summary.allowCount ?? 0} cleared all 5 rules`;

      el.countAll.textContent = String(summary.totalPools ?? state.watchlistRows.length);
      el.countBlock.textContent = String(summary.blockCount ?? 0);
      el.countAllow.textContent = String(summary.allowCount ?? 0);

      renderWatchlistRows();
    } catch (err) {
      el.watchdogTableBody.innerHTML = `
        <tr><td colspan="8" class="empty-cell">Failed to load watchlist: ${escapeHtml(err.message)}</td></tr>
      `;
    } finally {
      el.refreshWatchlistBtn.disabled = false;
    }
  }

  // Section 3: Live JSON-RPC 2.0 MCP Playground
  const MCP_PRESETS = {
    "tools/list": {
      label: "POST /mcp · jsonrpc 2.0 · tools/list",
      body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    },
    evaluate_agent_swap: {
      label: "POST /mcp · tools/call · evaluate_agent_swap (+800 bps)",
      body: {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "evaluate_agent_swap",
          arguments: {
            tokenQueryOrMint: "BONK",
            side: "BUY",
            amountUsd: 500,
            simulatedQuoteBpsOffset: 800,
          },
        },
      },
    },
    run_due_diligence_memo: {
      label: "POST /mcp · tools/call · run_due_diligence_memo (SOL)",
      body: {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "run_due_diligence_memo",
          arguments: {
            tokenQueryOrMint: "SOL",
            amountUsd: 1000,
          },
        },
      },
    },
    screen_agent_watchlist: {
      label: "POST /mcp · tools/call · screen_agent_watchlist ($1,000)",
      body: {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "screen_agent_watchlist",
          arguments: {
            amountUsd: 1000,
          },
        },
      },
    },
  };

  async function runMcpCall(presetKey) {
    const preset = MCP_PRESETS[presetKey] || MCP_PRESETS["tools/list"];
    document.querySelectorAll(".mcp-call-btn").forEach((b) => {
      b.classList.toggle("is-active", b.dataset.mcp === presetKey);
    });

    el.mcpRequestLabel.textContent = preset.label;
    el.mcpRequestPre.textContent = JSON.stringify(preset.body, null, 2);
    el.mcpResponseMeta.textContent = "LIVE RESPONSE (PENDING…)";
    el.mcpResponsePre.textContent = "Calling live Cloud Run POST /mcp…";

    const t0 = performance.now();
    try {
      const rpcRes = await apiJson("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(preset.body),
      });
      const elapsed = Math.round(performance.now() - t0);
      const formatted = JSON.stringify(rpcRes, null, 2);
      state.lastMcpJson = formatted;
      el.mcpResponseMeta.textContent = `LIVE RESPONSE · HTTP 200 · ${elapsed} ms`;
      el.mcpResponsePre.textContent = formatted;
    } catch (err) {
      el.mcpResponseMeta.textContent = "LIVE RESPONSE (ERROR)";
      el.mcpResponsePre.textContent = JSON.stringify({ error: err.message }, null, 2);
    }
  }

  // Section 4: Devnet SPL Memo Receipt
  async function generateBase64Tx() {
    const decision = state.currentDecision;
    const payerPubkey = el.payerPubkeyInput.value.trim() || CFG.defaultTestPubkey;
    const payload = {
      payerPubkey,
      verdict: decision?.verdict || "ALLOW",
      symbol: decision?.token?.symbol || "BONK",
      amountUsd: decision?.swap?.amountUsd ?? 500,
      quoteDivergencePct: decision?.swap?.quoteDivergencePct ?? 0,
      priceImpactPct: decision?.swap?.priceImpactPct ?? 0,
      decisionDigest: decision?.decisionDigest || "00000000",
    };

    el.txByteLengthBadge.textContent = "Building…";
    el.inspectBase64TxBtn.disabled = true;

    try {
      const receipt = await apiJson("/api/solana/attest-decision", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      el.txByteLengthBadge.textContent = `${receipt.byteLength} bytes · Devnet Slot ${receipt.devnetSlot}`;
      el.txInspectorPre.textContent = JSON.stringify(receipt, null, 2);
      el.walletStatusNote.textContent =
        `Built live unsigned SPL Memo v2 transaction (${receipt.byteLength} bytes) anchored to Devnet blockhash ${receipt.recentBlockhash}.`;
    } catch (err) {
      el.txByteLengthBadge.textContent = "Error";
      el.txInspectorPre.textContent = JSON.stringify({ error: err.message }, null, 2);
    } finally {
      el.inspectBase64TxBtn.disabled = false;
    }
  }

  async function handleWalletConnectAndSign() {
    const provider = window.solana || window.solflare || null;
    if (!provider) {
      el.walletStatusNote.textContent =
        "No Phantom/Solflare browser extension detected in this browser. Use 'Generate & Inspect Base64 SPL Memo Tx (No Wallet Needed)' to verify live Devnet SPL Memo v2 bytes.";
      await generateBase64Tx();
      return;
    }

    try {
      const resp = await provider.connect();
      const pubkey = resp?.publicKey?.toString?.() || provider.publicKey?.toString?.();
      if (pubkey) {
        el.payerPubkeyInput.value = pubkey;
        el.walletStatusNote.textContent = `Wallet connected (${pubkey}). Generating Devnet SPL Memo transaction…`;
        await generateBase64Tx();
      }
    } catch (err) {
      el.walletStatusNote.textContent = `Wallet connection declined or failed: ${err.message}`;
    }
  }

  // Judge Trace Telemetry
  async function loadJudgeTrace() {
    try {
      const trace = await apiJson("/api/judge-trace");
      el.heroApiHost.textContent = new URL(API).host;
      el.heroMainnetSlot.textContent = trace.solanaMainnet?.slot
        ? `#${trace.solanaMainnet.slot.toLocaleString("en-US")}`
        : "Live";
      el.heroDevnetSlot.textContent = trace.solanaDevnet?.slot
        ? `#${trace.solanaDevnet.slot.toLocaleString("en-US")}`
        : "Live";
      el.heroCgMode.textContent = trace.coingecko?.mode || "public-onchain+simple";

      const toolCount = trace.mcp?.toolCount ?? 4;
      el.kpiMcpTools.textContent = `${toolCount} · JSON-RPC 2.0`;
      el.kpiMcpTransports.textContent = (trace.mcp?.transports || ["stdio", "http-post"]).join(" + ");
      el.headerTelemetryText.textContent = `MCP ${toolCount} Tools · Mainnet + Devnet Live`;

      const usdc = trace.solanaMainnet?.probes?.USDC;
      const bonk = trace.solanaMainnet?.probes?.BONK;
      if (usdc && bonk) {
        el.footerMainnetProbes.textContent = `USDC ${usdc.mintAuthorityOption}/${usdc.freezeAuthorityOption} · BONK ${bonk.mintAuthorityOption}/${bonk.freezeAuthorityOption}`;
      }
      if (trace.solanaDevnet?.blockhash) {
        el.footerDevnetHash.textContent = `${trace.solanaDevnet.blockhash.slice(0, 16)}…`;
      }
      if (trace.coingecko) {
        el.footerCgSwr.textContent = `${trace.coingecko.liveFetches} live / ${trace.coingecko.cacheHits} hits / ${trace.coingecko.rateLimitHits429} 429s`;
      }
    } catch (err) {
      el.headerTelemetryText.textContent = `API check failed: ${err.message}`;
    }
  }

  function wireEvents() {
    initMobileMenu();

    // Static MCP config snippet
    el.mcpConfigPre.textContent = JSON.stringify(CFG.mcpConfigExample, null, 2);

    // Red-Team Presets
    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
    });

    // Quick Token Pills
    document.querySelectorAll("#quickTokenPills .chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        el.tokenInput.value = btn.dataset.token;
        syncTokenPills(btn.dataset.token);
      });
    });

    el.tokenInput.addEventListener("input", () => syncTokenPills(el.tokenInput.value));

    // Quick Amount Pills
    document.querySelectorAll("#quickAmountPills .chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        el.amountInput.value = btn.dataset.amount;
        syncAmountPills(btn.dataset.amount);
      });
    });

    el.amountInput.addEventListener("input", () => syncAmountPills(el.amountInput.value));

    el.sideBuyBtn.addEventListener("click", () => setSide("BUY"));
    el.sideSellBtn.addEventListener("click", () => setSide("SELL"));

    el.simForm.addEventListener("submit", (e) => {
      e.preventDefault();
      document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("is-active"));
      runEvaluateSwap();
    });

    el.copyMemoBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      copyText(el.dueDiligenceMemoPre.textContent, el.copyMemoBtn);
    });

    // Watchdog Filter Tabs
    document.querySelectorAll(".filter-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.watchlistFilter = tab.dataset.filter;
        document.querySelectorAll(".filter-tab").forEach((t) => {
          const active = t === tab;
          t.classList.toggle("is-active", active);
          t.setAttribute("aria-selected", String(active));
        });
        renderWatchlistRows();
      });
    });

    el.refreshWatchlistBtn.addEventListener("click", loadWatchlist);

    // Watchdog "Inspect ->" delegation
    el.watchdogTableBody.addEventListener("click", (e) => {
      const btn = e.target.closest(".inspect-btn");
      if (!btn) return;
      const mintOrSym = btn.dataset.inspectMint || btn.dataset.inspectSymbol;
      if (!mintOrSym) return;
      document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("is-active"));
      el.tokenInput.value = mintOrSym;
      el.amountInput.value = 1000;
      el.bpsOffsetInput.value = 0;
      syncTokenPills(btn.dataset.inspectSymbol || mintOrSym);
      syncAmountPills(1000);
      runEvaluateSwap();
      document.getElementById("simulator")?.scrollIntoView({ behavior: "smooth" });
    });

    // MCP Playground Buttons
    document.querySelectorAll(".mcp-call-btn").forEach((btn) => {
      btn.addEventListener("click", () => runMcpCall(btn.dataset.mcp));
    });

    el.copyMcpResponseBtn.addEventListener("click", () => {
      copyText(state.lastMcpJson || el.mcpResponsePre.textContent, el.copyMcpResponseBtn);
    });

    el.copyMcpConfigBtn.addEventListener("click", () => {
      copyText(el.mcpConfigPre.textContent, el.copyMcpConfigBtn);
    });

    // Section 4 Attestation
    el.inspectBase64TxBtn.addEventListener("click", generateBase64Tx);
    el.connectWalletTxBtn.addEventListener("click", handleWalletConnectAndSign);
  }

  async function boot() {
    wireEvents();
    await Promise.all([
      loadJudgeTrace(),
      loadWatchlist(),
      runEvaluateSwap(),
      runMcpCall("evaluate_agent_swap"),
    ]);
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
