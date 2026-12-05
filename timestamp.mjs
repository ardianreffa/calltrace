// Timestamps CONCEPT.md on Solana devnet with a memo tx.
// Usage: npm i @solana/web3.js@1 && node timestamp.mjs
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Connection, Keypair, Transaction, TransactionInstruction, PublicKey,
  LAMPORTS_PER_SOL, clusterApiUrl, sendAndConfirmTransaction } from "@solana/web3.js";

// Memo v1 program (the v2 program id failed on devnet on 2026-12-05).
const MEMO = new PublicKey("Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo");
const hash = createHash("sha256").update(readFileSync("CONCEPT.md")).digest("hex");
const conn = new Connection(clusterApiUrl("devnet"), "confirmed");

// Throwaway devnet key, stored locally (never commit it).
const keyFile = "devnet-key.json";
const kp = existsSync(keyFile)
  ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keyFile))))
  : Keypair.generate();
if (!existsSync(keyFile)) writeFileSync(keyFile, JSON.stringify([...kp.secretKey]));

if ((await conn.getBalance(kp.publicKey)) < 0.001 * LAMPORTS_PER_SOL) {
  // The devnet RPC airdrop is closed: fund this address at https://faucet.solana.com
  console.log("Fund this devnet address at https://faucet.solana.com, then re-run:");
  console.log(kp.publicKey.toBase58());
  process.exit(1);
}

const memo = `calltrace:concept:v1|sha256:${hash}|2026-12-05`;
const tx = new Transaction().add(new TransactionInstruction({
  programId: MEMO, keys: [], data: Buffer.from(memo, "utf8") }));
const sig = await sendAndConfirmTransaction(conn, tx, [kp]);
console.log("memo:", memo);
console.log(`https://explorer.solana.com/tx/${sig}?cluster=devnet`);
