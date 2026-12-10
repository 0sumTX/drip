import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export class DripError extends Error {
  constructor(status, code, message, body = null) {
    super(message ? `drip HTTP ${status} (${code}): ${message}` : `drip HTTP ${status} (${code})`);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export function base58Encode(bytes) {
  assert(bytes instanceof Uint8Array, "bytes must be a Uint8Array");
  if (bytes.length === 0) return "";
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  let value = 0n;
  for (let i = zeros; i < bytes.length; i++) {
    value = (value << 8n) | BigInt(bytes[i]);
  }
  let encoded = "";
  while (value > 0n) {
    const rem = Number(value % 58n);
    encoded = BASE58_ALPHABET[rem] + encoded;
    value /= 58n;
  }
  return "1".repeat(zeros) + encoded;
}

/**
 * Generates an ephemeral Ed25519 Solana keypair using Node's built-in crypto.
 * Returns the base58 public address and the 64-byte Solana CLI keypair array ([...seed32, ...pub32]).
 */
export function generateSolanaKeypair() {
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  const seed = Buffer.from(jwk.d, "base64url");
  const pub = Buffer.from(jwk.x, "base64url");
  assert.equal(seed.length, 32, "Expected 32-byte Ed25519 seed");
  assert.equal(pub.length, 32, "Expected 32-byte Ed25519 public key");
  const secretKey = Array.from(Buffer.concat([seed, pub]));
  return { address: base58Encode(pub), secretKey };
}

export function hasLeadingZeroBits(hash, bits) {
  const fullBytes = Math.floor(bits / 8);
  for (let i = 0; i < fullBytes; i++) if (hash[i] !== 0) return false;
  const rem = bits % 8;
  if (rem === 0) return true;
  return (hash[fullBytes] & (0xff << (8 - rem))) === 0;
}

/** Solves optional 428 pow_required SHA-256 Hashcash challenges from 0tx.io/drip. */
export function solvePow(challenge, bits) {
  assert(typeof challenge === "string" && challenge.length > 0, "Invalid PoW challenge");
  assert(Number.isInteger(bits) && bits >= 0 && bits <= 28, `Unsupported PoW difficulty (${bits} bits)`);
  for (let i = 0; ; i++) {
    const nonce = i.toString(36);
    const digest = createHash("sha256").update(`${challenge}:${nonce}`).digest();
    if (hasLeadingZeroBits(digest, bits)) return nonce;
  }
}

export function validateAddress(address) {
  assert(typeof address === "string" && BASE58_RE.test(address), `Invalid Solana devnet wallet address: ${address}`);
  return address;
}

export async function requestDrip({ apiUrl = "https://0tx.io", address, fetchImpl = fetch }) {
  const devnetAddress = validateAddress(address);
  const url = `${apiUrl.replace(/\/+$/, "")}/drip/v1/sol`;
  const post = async (payload) => {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "0tx-drip-action/1",
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    const body = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, body };
  };

  let res = await post({ devnet_address: devnetAddress });
  let solvedPow = false;

  if (res.status === 428 && res.body?.error === "pow_required" && typeof res.body.pow_challenge === "string") {
    const nonce = solvePow(res.body.pow_challenge, res.body.bits);
    solvedPow = true;
    res = await post({
      devnet_address: devnetAddress,
      pow_challenge: res.body.pow_challenge,
      pow_nonce: nonce,
    });
  }

  if (!res.ok) {
    throw new DripError(
      res.status,
      res.body?.error ?? "unknown_error",
      res.body?.message ?? "",
      res.body,
    );
  }

  assert(res.body && res.body.network === "devnet" && typeof res.body.devnet_tx === "string", "Unexpected drip response");
  return {
    sol: res.body.sol,
    network: res.body.network,
    address: res.body.devnet_address ?? devnetAddress,
    tx: res.body.devnet_tx,
    explorer: res.body.explorer ?? `https://explorer.solana.com/tx/${res.body.devnet_tx}?cluster=devnet`,
    nextAvailableAt: res.body.next_available_at ?? "",
    solvedPow,
  };
}

export function formatSummary(result, { generated = false, keypairPath = "" } = {}) {
  const lines = [
    "### 0tx drip · Solana Devnet Funding",
    "",
    "| Field | Value |",
    "| --- | --- |",
    `| **Amount** | \`${result.sol} devnet SOL\` |`,
    `| **Wallet** | \`${result.address}\`${generated ? " *(ephemeral keypair generated)*" : ""} |`,
    `| **Transaction** | [View on Solana Explorer](${result.explorer}) |`,
  ];
  if (keypairPath) lines.push(`| **Keypair File** | \`${keypairPath}\` |`);
  if (result.nextAvailableAt) lines.push(`| **Next Drip** | \`${result.nextAvailableAt}\` |`);
  lines.push("", '<sub>Funded via <a href="https://0tx.io/drip">0tx.io/drip</a> (devnet SOL only, no account or captcha).</sub>');
  return lines.join("\n");
}
