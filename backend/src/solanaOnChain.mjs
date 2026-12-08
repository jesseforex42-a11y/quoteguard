/**
 * Live Solana Mainnet SPL Mint Authority Decoder + Devnet SPL Memo v2 Builder.
 * Zero heavy SDK dependencies — pure Node 22 + strict Base58 codec & wire layout.
 */

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_MAP = new Map([...BASE58_ALPHABET].map((c, i) => [c, i]));

export const SPL_TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const SPL_TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const SPL_MEMO_V2_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

const DEFAULT_MAINNET_RPC = process.env.SOLANA_MAINNET_RPC || "https://api.mainnet-beta.solana.com";
const DEFAULT_DEVNET_RPC = process.env.SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";
const MINT_CACHE_TTL_MS = 10 * 60_000;
const RPC_TIMEOUT_MS = 6_500;

export class InvalidPubkeyError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidPubkeyError";
    this.statusCode = 400;
  }
}

/**
 * Decode Base58 string to Uint8Array.
 * @param {string} str
 * @returns {Uint8Array}
 */
export function base58Decode(str) {
  if (typeof str !== "string" || str.length === 0) {
    throw new InvalidPubkeyError("Base58 string must be non-empty");
  }
  const bytes = [];
  for (const ch of str) {
    const val = BASE58_MAP.get(ch);
    if (val === undefined) {
      throw new InvalidPubkeyError(`Invalid Base58 character "${ch}"`);
    }
    let carry = val;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of str) {
    if (ch !== "1") break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

/**
 * Encode Uint8Array/Buffer to Base58 string.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function base58Encode(bytes) {
  if (!bytes || bytes.length === 0) return "";
  const digits = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i += 1) {
      carry += digits[i] << 8;
      digits[i] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let out = "";
  for (const byte of bytes) {
    if (byte !== 0) break;
    out += "1";
  }
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    out += BASE58_ALPHABET[digits[i]];
  }
  return out;
}

/**
 * Strictly validate a Solana 32-byte Base58 public key.
 * @param {unknown} pubkey
 * @returns {Uint8Array}
 */
export function assertValidSolanaPubkey(pubkey) {
  if (typeof pubkey !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pubkey)) {
    throw new InvalidPubkeyError("Invalid Solana Base58 public key format");
  }
  const decoded = base58Decode(pubkey);
  if (decoded.length !== 32) {
    throw new InvalidPubkeyError(`Invalid Solana public key byte length (${decoded.length}, expected 32)`);
  }
  return decoded;
}

export function isValidBase58Pubkey(pubkey) {
  try {
    assertValidSolanaPubkey(pubkey);
    return true;
  } catch {
    return false;
  }
}

/**
 * Decode raw SPL Token / Token-2022 82+ byte Mint account buffer.
 * @param {Buffer} buf
 */
export function decodeSplMintBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 82) {
    throw new Error(`Invalid SPL Mint buffer length: ${buf?.length ?? 0}`);
  }
  const mintAuthorityOption = buf.readUInt32LE(0);
  const mintAuthority =
    mintAuthorityOption === 1 ? base58Encode(buf.subarray(4, 36)) : null;
  const supplyRaw = buf.readBigUInt64LE(36).toString();
  const decimals = buf.readUInt8(44);
  const isInitialized = buf.readUInt8(45) === 1;
  const freezeAuthorityOption = buf.readUInt32LE(46);
  const freezeAuthority =
    freezeAuthorityOption === 1 ? base58Encode(buf.subarray(50, 82)) : null;

  return {
    mintAuthorityOption,
    mintAuthorityActive: mintAuthorityOption === 1,
    mintAuthority,
    supplyRaw,
    decimals,
    isInitialized,
    freezeAuthorityOption,
    freezeAuthorityActive: freezeAuthorityOption === 1,
    freezeAuthority,
    byteLength: buf.length,
  };
}

function encodeCompactU16(val) {
  const out = [];
  let rem = val;
  while (true) {
    let elem = rem & 0x7f;
    rem >>= 7;
    if (rem === 0) {
      out.push(elem);
      break;
    }
    elem |= 0x80;
    out.push(elem);
  }
  return Uint8Array.from(out);
}

/**
 * Build an unsigned Solana legacy transaction invoking SPL Memo v2.
 * Ready for wallet / agent signing.
 */
export function encodeLegacyMemoTransaction({ payerPubkey, recentBlockhash, memoText }) {
  const payerBytes = assertValidSolanaPubkey(payerPubkey);
  const blockhashBytes = assertValidSolanaPubkey(recentBlockhash);
  const memoProgramBytes = assertValidSolanaPubkey(SPL_MEMO_V2_PROGRAM_ID);
  const memoBytes = Buffer.from(memoText, "utf8");

  // Message header: 1 required signature, 0 readonly signed, 1 readonly unsigned (Memo program)
  const header = Uint8Array.from([1, 0, 1]);
  const numAccounts = encodeCompactU16(2);
  const numInstructions = encodeCompactU16(1);
  const ixProgramIdIndex = Uint8Array.from([1]);
  const ixAccountIndicesLen = encodeCompactU16(1);
  const ixAccountIndices = Uint8Array.from([0]);
  const ixDataLen = encodeCompactU16(memoBytes.length);

  const message = Buffer.concat([
    Buffer.from(header),
    Buffer.from(numAccounts),
    Buffer.from(payerBytes),
    Buffer.from(memoProgramBytes),
    Buffer.from(blockhashBytes),
    Buffer.from(numInstructions),
    Buffer.from(ixProgramIdIndex),
    Buffer.from(ixAccountIndicesLen),
    Buffer.from(ixAccountIndices),
    Buffer.from(ixDataLen),
    memoBytes,
  ]);

  // Wire transaction: 1 empty 64-byte signature slot + serialized message
  const wireTx = Buffer.concat([
    Buffer.from(encodeCompactU16(1)),
    Buffer.alloc(64, 0),
    message,
  ]);

  return {
    transactionBase64: wireTx.toString("base64"),
    messageBase64: message.toString("base64"),
    byteLength: wireTx.length,
  };
}

export class SolanaOnChainClient {
  constructor(options = {}) {
    this.mainnetRpcUrl = options.mainnetRpcUrl ?? DEFAULT_MAINNET_RPC;
    this.devnetRpcUrl = options.devnetRpcUrl ?? DEFAULT_DEVNET_RPC;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.mintCacheTtlMs = options.mintCacheTtlMs ?? MINT_CACHE_TTL_MS;
    this.mintCache = new Map();
  }

  async rpcCall(url, method, params) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Solana RPC HTTP ${res.status} on ${method}`);
      }
      const json = await res.json();
      if (json.error) {
        throw new Error(`Solana RPC ${method} error ${json.error.code}: ${json.error.message}`);
      }
      return json.result;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Batch-decode SPL Mint accounts via Solana Mainnet getMultipleAccounts with 10-min cache.
   * @param {string[]} mints
   * @returns {Promise<{ audits: Record<string, any>, slot: number | null, dataSource: string }>}
   */
  async auditMints(mints) {
    const unique = [...new Set(mints.filter((m) => isValidBase58Pubkey(m)))];
    const now = Date.now();
    const audits = {};
    const toFetch = [];

    for (const mint of unique) {
      const cached = this.mintCache.get(mint);
      if (cached && now - cached.storedAtMs < this.mintCacheTtlMs) {
        audits[mint] = { ...cached.data, dataSource: "cached" };
      } else {
        toFetch.push(mint);
      }
    }

    if (toFetch.length === 0) {
      const slots = Object.values(audits)
        .map((a) => a.slot)
        .filter(Boolean);
      return {
        audits,
        slot: slots.length ? Math.max(...slots) : null,
        dataSource: "cached",
      };
    }

    let latestSlot = null;
    try {
      // Solana getMultipleAccounts accepts up to 100 keys per request
      for (let i = 0; i < toFetch.length; i += 100) {
        const chunk = toFetch.slice(i, i + 100);
        const result = await this.rpcCall(this.mainnetRpcUrl, "getMultipleAccounts", [
          chunk,
          { encoding: "base64", commitment: "confirmed" },
        ]);
        const slot = result?.context?.slot ?? null;
        if (slot) latestSlot = slot;
        const values = result?.value || [];

        chunk.forEach((mint, idx) => {
          const acc = values[idx];
          if (!acc || !acc.data?.[0]) {
            const unknownAudit = {
              mint,
              found: false,
              ownerProgram: acc?.owner || null,
              mintAuthorityOption: null,
              mintAuthorityActive: null,
              mintAuthority: null,
              freezeAuthorityOption: null,
              freezeAuthorityActive: null,
              freezeAuthority: null,
              decimals: null,
              slot,
              rpcUrl: this.mainnetRpcUrl,
              fetchedAtUtc: new Date().toISOString(),
              dataSource: "live",
            };
            audits[mint] = unknownAudit;
            return;
          }

          const rawBuf = Buffer.from(acc.data[0], "base64");
          const decoded = decodeSplMintBuffer(rawBuf);
          const entry = {
            mint,
            found: true,
            ownerProgram: acc.owner,
            tokenStandard:
              acc.owner === SPL_TOKEN_2022_PROGRAM_ID ? "Token-2022" : "SPL-Token",
            ...decoded,
            slot,
            rpcUrl: this.mainnetRpcUrl,
            fetchedAtUtc: new Date().toISOString(),
            dataSource: "live",
          };
          this.mintCache.set(mint, { data: entry, storedAtMs: Date.now() });
          audits[mint] = entry;
        });
      }

      return { audits, slot: latestSlot, dataSource: "live" };
    } catch (err) {
      for (const mint of toFetch) {
        audits[mint] = {
          mint,
          found: false,
          ownerProgram: null,
          mintAuthorityOption: null,
          mintAuthorityActive: null,
          freezeAuthorityOption: null,
          freezeAuthorityActive: null,
          decimals: null,
          slot: null,
          rpcUrl: this.mainnetRpcUrl,
          fetchedAtUtc: new Date().toISOString(),
          dataSource: "rpc-unavailable",
          error: err.message,
        };
      }
      return { audits, slot: null, dataSource: "rpc-unavailable", error: err.message };
    }
  }

  async auditMint(mint) {
    assertValidSolanaPubkey(mint);
    const { audits } = await this.auditMints([mint]);
    return audits[mint];
  }

  /**
   * Fetch live Devnet blockhash and build a signed-ready Base64 SPL Memo v2 receipt tx.
   */
  async buildDevnetMemoReceipt({
    payerPubkey,
    verdict,
    symbol,
    amountUsd,
    quoteDivergencePct,
    priceImpactPct,
    decisionDigest,
  }) {
    assertValidSolanaPubkey(payerPubkey);

    const result = await this.rpcCall(this.devnetRpcUrl, "getLatestBlockhash", [
      { commitment: "finalized" },
    ]);
    const recentBlockhash = result?.value?.blockhash;
    const lastValidBlockHeight = result?.value?.lastValidBlockHeight ?? null;
    const devnetSlot = result?.context?.slot ?? null;
    if (!recentBlockhash) {
      throw new Error("Solana Devnet RPC did not return a recentBlockhash");
    }

    const cleanSym = String(symbol || "TOKEN")
      .replace(/\|/g, "")
      .slice(0, 16);
    const amtStr = Number(amountUsd ?? 0).toFixed(2);
    const divStr = Number(quoteDivergencePct ?? 0).toFixed(2);
    const impStr = Number(priceImpactPct ?? 0).toFixed(2);
    const hash8 = String(decisionDigest || "00000000").slice(0, 8);

    const memoText = `QuoteGuard|${verdict}|${cleanSym}|USD:${amtStr}|DIV:${divStr}%|IMP:${impStr}%|SHA:${hash8}|CG`;

    const encoded = encodeLegacyMemoTransaction({
      payerPubkey,
      recentBlockhash,
      memoText,
    });

    return {
      network: "devnet",
      rpcUrl: this.devnetRpcUrl,
      memoProgramId: SPL_MEMO_V2_PROGRAM_ID,
      payerPubkey,
      recentBlockhash,
      lastValidBlockHeight,
      devnetSlot,
      memoText,
      transactionBase64: encoded.transactionBase64,
      messageBase64: encoded.messageBase64,
      byteLength: encoded.byteLength,
      generatedAtUtc: new Date().toISOString(),
    };
  }

  async probeDevnetBlockhash() {
    const result = await this.rpcCall(this.devnetRpcUrl, "getLatestBlockhash", [
      { commitment: "finalized" },
    ]);
    return {
      network: "devnet",
      rpcUrl: this.devnetRpcUrl,
      blockhash: result?.value?.blockhash || null,
      lastValidBlockHeight: result?.value?.lastValidBlockHeight ?? null,
      slot: result?.context?.slot ?? null,
    };
  }
}
