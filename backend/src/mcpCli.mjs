#!/usr/bin/env node
import readline from "node:readline";
import { CoinGeckoClient } from "./coingecko.mjs";
import { SolanaOnChainClient } from "./solanaOnChain.mjs";
import { QuoteGuardMcpServer } from "./mcpServer.mjs";

const cgClient = new CoinGeckoClient();
const solanaClient = new SolanaOnChainClient();
const mcpServer = new QuoteGuardMcpServer({ cgClient, solanaClient });

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const parseErr = {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: `Parse error: ${err.message}` },
    };
    process.stdout.write(`${JSON.stringify(parseErr)}\n`);
    return;
  }

  try {
    const response = await mcpServer.handleMessage(parsed);
    if (response !== null) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  } catch (err) {
    const internalErr = {
      jsonrpc: "2.0",
      id: parsed?.id ?? null,
      error: { code: -32603, message: err.message },
    };
    process.stdout.write(`${JSON.stringify(internalErr)}\n`);
  }
});
