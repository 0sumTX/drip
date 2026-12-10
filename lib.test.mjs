import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import {
  DripError,
  base58Encode,
  formatSummary,
  generateSolanaKeypair,
  hasLeadingZeroBits,
  requestDrip,
  solvePow,
} from "./lib.mjs";

const jsonRes = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("base58Encode handles leading zero bytes (System Program) and arbitrary bytes", () => {
  assert.equal(base58Encode(new Uint8Array(32)), "1".repeat(32));
  assert.equal(base58Encode(new Uint8Array([0, 0, 1])), "112");
  assert.equal(base58Encode(Buffer.from("hello world")), "StV1DL6CwTryKyV");
});

test("generateSolanaKeypair produces a valid 64-byte Solana CLI keypair whose last 32 bytes encode to address", () => {
  const kp = generateSolanaKeypair();
  assert.equal(kp.secretKey.length, 64);
  for (const b of kp.secretKey) assert.ok(Number.isInteger(b) && b >= 0 && b <= 255);
  assert.equal(base58Encode(Uint8Array.from(kp.secretKey.slice(32))), kp.address);
  assert.match(kp.address, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
});

test("solvePow finds a nonce with at least bits leading zero bits (including non-byte-aligned bits)", () => {
  const challenge = "1800000000000.abcdef0123456789.0123456789abcdef";
  const nonce = solvePow(challenge, 10);
  const digest = createHash("sha256").update(`${challenge}:${nonce}`).digest();
  assert.equal(hasLeadingZeroBits(digest, 10), true);
});

test("requestDrip happy path returns tx, explorer, and sol", async () => {
  const kp = generateSolanaKeypair();
  let seenBody = null;
  const out = await requestDrip({
    address: kp.address,
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://0tx.io/drip/v1/sol");
      assert.equal(init.method, "POST");
      seenBody = JSON.parse(init.body);
      return jsonRes({
        sol: 0.1,
        network: "devnet",
        devnet_address: kp.address,
        devnet_tx: "5sigDevnetTx",
        explorer: "https://explorer.solana.com/tx/5sigDevnetTx?cluster=devnet",
        next_available_at: "2030-01-02T00:00:00.000Z",
      });
    },
  });
  assert.deepEqual(seenBody, { devnet_address: kp.address });
  assert.equal(out.sol, 0.1);
  assert.equal(out.tx, "5sigDevnetTx");
  assert.equal(out.solvedPow, false);
});

test("requestDrip automatically solves 428 pow_required and retries once", async () => {
  const kp = generateSolanaKeypair();
  const challenge = "1800000000000.deadbeef.cafebabe";
  const bodies = [];
  let attempt = 0;
  const out = await requestDrip({
    address: kp.address,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      attempt++;
      if (attempt === 1) {
        return jsonRes({ error: "pow_required", pow_challenge: challenge, bits: 8 }, 428);
      }
      const digest = createHash("sha256").update(`${body.pow_challenge}:${body.pow_nonce}`).digest();
      assert.equal(hasLeadingZeroBits(digest, 8), true);
      return jsonRes({
        sol: 0.1,
        network: "devnet",
        devnet_address: kp.address,
        devnet_tx: "5powTx",
      });
    },
  });
  assert.equal(attempt, 2);
  assert.equal(out.solvedPow, true);
  assert.equal(out.tx, "5powTx");
  assert.equal(bodies[1].pow_challenge, challenge);
});

test("requestDrip throws DripError on 429 / 503", async () => {
  const kp = generateSolanaKeypair();
  await assert.rejects(
    () =>
      requestDrip({
        address: kp.address,
        fetchImpl: async () => jsonRes({ error: "ip_limit", message: "cap hit" }, 429),
      }),
    (err) => err instanceof DripError && err.status === 429 && err.code === "ip_limit",
  );
});

test("formatSummary renders markdown table with Explorer link and keypair path", () => {
  const md = formatSummary(
    {
      sol: 0.1,
      address: "BwN9CVUyyQoxtHzm21bzjLxJHzLTpmebbRiLRCD26Rgm",
      explorer: "https://explorer.solana.com/tx/abc?cluster=devnet",
      nextAvailableAt: "2030-01-02T00:00:00.000Z",
    },
    { generated: true, keypairPath: "/tmp/kp.json" },
  );
  assert.match(md, /0\.1 devnet SOL/);
  assert.match(md, /ephemeral keypair generated/);
  assert.match(md, /\/tmp\/kp\.json/);
});

test("CLI index.mjs generates keypair, masks secret, exports SOLANA_KEYPAIR, and handles fail-on-limit=false", async () => {
  let mode = "ok";
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw);
      res.setHeader("content-type", "application/json");
      if (mode === "limit") {
        res.statusCode = 429;
        res.end(JSON.stringify({ error: "ip_limit", message: "24h cap reached" }));
        return;
      }
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          sol: 0.1,
          network: "devnet",
          devnet_address: body.devnet_address,
          devnet_tx: "5mockTxSig",
          explorer: "https://explorer.solana.com/tx/5mockTxSig?cluster=devnet",
          next_available_at: "2030-01-02T00:00:00.000Z",
        }),
      );
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const dir = mkdtempSync(join(tmpdir(), "drip-action-test-"));
  try {
    const outFile = join(dir, "out.txt");
    const envFile = join(dir, "env.txt");
    const sumFile = join(dir, "sum.md");
    const kpFile = join(dir, "kp.json");

    const run1 = await execFileAsync(process.execPath, [new URL("./index.mjs", import.meta.url).pathname], {
      env: {
        ...process.env,
        GITHUB_ACTIONS: "true",
        GITHUB_OUTPUT: outFile,
        GITHUB_ENV: envFile,
        GITHUB_STEP_SUMMARY: sumFile,
        API_URL: `http://127.0.0.1:${port}`,
        KEYPAIR_PATH: kpFile,
      },
      encoding: "utf8",
    });
    const kpBytes = JSON.parse(readFileSync(kpFile, "utf8"));
    assert.equal(kpBytes.length, 64);
    assert.ok(run1.stdout.includes(`::add-mask::${JSON.stringify(kpBytes)}`));
    const outs = readFileSync(outFile, "utf8");
    assert.match(outs, /status=dripped/);
    assert.match(outs, /tx=5mockTxSig/);
    assert.equal(readFileSync(envFile, "utf8").trim(), `SOLANA_KEYPAIR=${kpFile}`);
    assert.match(readFileSync(sumFile, "utf8"), /0tx drip/);

    // Now test fail-on-limit=false on 429
    mode = "limit";
    const outFile2 = join(dir, "out2.txt");
    const run2 = await execFileAsync(process.execPath, [new URL("./index.mjs", import.meta.url).pathname], {
      env: {
        ...process.env,
        GITHUB_ACTIONS: "true",
        GITHUB_OUTPUT: outFile2,
        API_URL: `http://127.0.0.1:${port}`,
        ADDRESS: base58Encode(Uint8Array.from(kpBytes.slice(32))),
        FAIL_ON_LIMIT: "false",
      },
      encoding: "utf8",
    });
    assert.match(run2.stdout, /::warning::/);
    assert.match(readFileSync(outFile2, "utf8"), /status=rate_limited/);
  } finally {
    server.closeAllConnections?.();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
