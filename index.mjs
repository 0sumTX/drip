import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DripError, formatSummary, generateSolanaKeypair, requestDrip } from "./lib.mjs";

const envStr = (k, fallback = "") => (process.env[k] ?? fallback).trim();
const envBool = (k, fallback = false) => {
  const v = envStr(k).toLowerCase();
  if (!v) return fallback;
  return v === "true" || v === "1" || v === "yes";
};

function setOutputs(map) {
  const outPath = process.env.GITHUB_OUTPUT;
  if (!outPath) return;
  const lines = [];
  for (const [k, v] of Object.entries(map)) {
    if (v === undefined || v === null) continue;
    lines.push(`${k}=${String(v).replace(/[\r\n]+/g, " ")}`);
  }
  if (lines.length) appendFileSync(outPath, lines.join("\n") + "\n");
}

function exportEnv(name, value) {
  const envPath = process.env.GITHUB_ENV;
  if (envPath && value) appendFileSync(envPath, `${name}=${value}\n`);
}

function appendSummary(md) {
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n\n");
  }
}

async function main() {
  const apiUrl = envStr("API_URL", "https://0tx.io");
  const failOnLimit = envBool("FAIL_ON_LIMIT", true);
  const exportSolanaKeypair = envBool("EXPORT_SOLANA_KEYPAIR", true);

  let address = envStr("ADDRESS");
  let keypairPath = "";
  let generated = false;

  if (!address) {
    const kp = generateSolanaKeypair();
    address = kp.address;
    generated = true;
    const rawPath = envStr("KEYPAIR_PATH") || `${envStr("RUNNER_TEMP", "/tmp")}/0tx-devnet-keypair.json`;
    keypairPath = resolve(rawPath);
    mkdirSync(dirname(keypairPath), { recursive: true });
    const serialized = JSON.stringify(kp.secretKey);
    if (process.env.GITHUB_ACTIONS === "true") {
      console.log(`::add-mask::${serialized}`);
    }
    writeFileSync(keypairPath, serialized, { mode: 0o600 });
    if (exportSolanaKeypair) {
      exportEnv("SOLANA_KEYPAIR", keypairPath);
    }
    console.log(`Generated ephemeral devnet keypair ${address} at ${keypairPath}`);
  }

  try {
    const result = await requestDrip({ apiUrl, address });
    appendSummary(formatSummary(result, { generated, keypairPath }));
    setOutputs({
      address: result.address,
      "keypair-path": keypairPath,
      sol: result.sol,
      tx: result.tx,
      "explorer-url": result.explorer,
      "next-available-at": result.nextAvailableAt,
      status: "dripped",
    });
  } catch (err) {
    if (!failOnLimit && err instanceof DripError && (err.status === 429 || err.status === 503)) {
      console.log(`::warning::${err.message}`);
      setOutputs({
        address,
        "keypair-path": keypairPath,
        status: "rate_limited",
      });
      return;
    }
    throw err;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
