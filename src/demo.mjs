#!/usr/bin/env node
// Deterministic local-Anvil demo of two Claude Agent SDK-compatible SIC MCP roles.
// It uses the exact same stdio server env objects that buildClaudeAgentOptions
// hands to Claude. No Anthropic credential is needed or read for this script:
// this is the tool/transaction path, not a model response.

import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createPublicClient, http, getAddress, formatUnits, parseAbi } from "viem";
import { SIC_MCP_SPEC, sicServerEnv } from "./claude-options.mjs";

const POSTER = { address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906", privateKey: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" };
const WORKER = { address: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65", privateKey: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a" };
const USDC_ABI = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const AMOUNT_USDC = "1";
const SPEC = "Write a two-sentence status report on the SIC escrow.";
const RESULT = "SIC locks USDC until the poster accepts the result. On acceptance the worker is paid the amount minus a 0.50% protocol fee.";

function readBroadcast(file) {
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  const creates = (j.transactions ?? []).filter((tx) => tx.transactionType === "CREATE");
  const usdc = creates.find((tx) => tx.contractName === "MockUSDC")?.contractAddress;
  const escrow = creates.find((tx) => tx.contractName === "SICEscrow")?.contractAddress;
  if (!usdc || !escrow) throw new Error(`Missing MockUSDC/SICEscrow CREATE in ${file}`);
  return { usdc: getAddress(usdc), escrow: getAddress(escrow) };
}

function bodyText(result) {
  const text = (result.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  if (result.isError) throw new Error(`MCP tool error: ${text}`);
  try { return JSON.parse(text); } catch { return text; }
}

async function openRole(name, env) {
  const transport = new StdioClientTransport({ command: "npx", args: ["-y", SIC_MCP_SPEC], env });
  const client = new Client({ name: `sic-${name}-demo`, version: "0.1.0" });
  await client.connect(transport);
  return { name, client, transport };
}

async function call(role, tool, args = {}) {
  const res = await role.client.callTool({ name: tool, arguments: args });
  const out = bodyText(res);
  console.log(`  ${role.name}.${tool} -> ${JSON.stringify(out).slice(0, 600)}`);
  return out;
}

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERT: ${message}`);
  console.log(`  PASS  ${message}`);
}

async function main() {
  if (process.env.SIC_ALLOW_MAINNET === "true") throw new Error("This demo is local Anvil only; mainnet is refused.");
  const b = process.env.SIC_BROADCAST_JSON;
  if (!b) throw new Error("Set SIC_BROADCAST_JSON to the local DeployLocal broadcast JSON.");
  const rpcUrl = process.env.SIC_RPC_URL ?? "http://127.0.0.1:18545";
  const { usdc, escrow } = readBroadcast(b);
  const chainId = await createPublicClient({ transport: http(rpcUrl) }).getChainId();
  if (chainId !== 31337 && chainId !== 1337) throw new Error(`Expected local Anvil chain 31337/1337, got ${chainId}`);
  console.log(`SIC local Anvil demo: chain=${chainId} escrow=${escrow} usdc=${usdc}`);

  const base = { rpcUrl, escrowAddress: escrow, usdcAddress: usdc, maxTaskUsdc: "5" };
  const posterEnv = sicServerEnv({ role: "poster", ...base, privateKey: POSTER.privateKey, allowWrites: true });
  const workerEnv = sicServerEnv({ role: "worker", ...base, privateKey: WORKER.privateKey, allowWrites: true });
  const guardEnv = sicServerEnv({ role: "poster", ...base, privateKey: POSTER.privateKey, allowWrites: false });

  // This is the same server/environment contract handed to Claude by buildClaudeAgentOptions.
  const poster = await openRole("poster", posterEnv);
  const worker = await openRole("worker", workerEnv);
  const guard = await openRole("guard", guardEnv);

  const pub = createPublicClient({ transport: http(rpcUrl) });
  const balance = (address) => pub.readContract({ address: usdc, abi: USDC_ABI, functionName: "balanceOf", args: [getAddress(address)] });
  try {
    const [poster0, worker0] = await Promise.all([balance(POSTER.address), balance(WORKER.address)]);
    console.log(`Balances before: poster=${formatUnits(poster0, 6)} worker=${formatUnits(worker0, 6)}`);
    assert(poster0 === 10000_000000n && worker0 === 0n, "Anvil deploy funded the poster with 10,000 MockUSDC and worker with 0");

    // Guard 1: without SIC_MCP_ALLOW_WRITES=true, the same write call is a dry run.
    const dry = await call(guard, "sic_post_task", { amountUsdc: AMOUNT_USDC, inSeconds: "3600", spec: SPEC, worker: WORKER.address });
    assert(dry.dryRun === true && dry.taskId === undefined, "write-disabled guard returned dryRun=true with no task id");
    await guard.client.close();

    const cfg = await call(poster, "sic_config");
    assert(cfg.writesEnabled === true && Number(cfg.feeBps) === 50 && cfg.chainId === chainId, "poster MCP server sees writes enabled, 50 bps fee, correct chain");
    const quote = await call(poster, "sic_quote", { amountUsdc: AMOUNT_USDC });
    assert(quote.amountUsdc === "1.000000" && quote.fee === "5000" && quote.workerNet === "995000", "quote: 1 USDC -> fee 0.005 USDC, worker net 0.995 USDC");

    const posted = await call(poster, "sic_post_task", { amountUsdc: AMOUNT_USDC, inSeconds: "3600", spec: SPEC, worker: WORKER.address });
    assert(posted.dryRun === false && posted.taskId === "1" && /^0x[0-9a-f]{64}$/i.test(posted.tx), "poster.postAndAssign sent a local tx and created task 1");
    const taskId = posted.taskId;
    let task = await call(worker, "sic_read_task", { taskId });
    assert(task.statusName === "Assigned" && getAddress(task.worker) === getAddress(WORKER.address), "atomic postAndAssign assigned task 1 to the worker");

    const submitted = await call(worker, "sic_submit", { taskId, result: RESULT });
    assert(submitted.dryRun === false && (submitted.status === "Submitted" || submitted.status === "Submitted "), "worker submitted the result");
    task = await call(poster, "sic_read_task", { taskId });
    assert(task.statusName === "Submitted", "poster reads task 1 as Submitted before releasing funds");

    const accepted = await call(poster, "sic_accept", { taskId });
    assert(accepted.dryRun === false && accepted.status === "Accepted", "poster.accept accepted the submission");
    task = await call(worker, "sic_read_task", { taskId });
    assert(task.statusName === "Accepted", "worker reads task 1 as Accepted");
    const [poster1, worker1, fee1, escrow1] = await Promise.all([balance(POSTER.address), balance(WORKER.address), balance(cfg.feeRecipient), balance(escrow)]);
    console.log(`Balances after: poster=${formatUnits(poster1, 6)} worker=${formatUnits(worker1, 6)} feeRecipient=${formatUnits(fee1, 6)} escrow=${formatUnits(escrow1, 6)}`);
    assert(poster0 - poster1 === 1_000000n, "poster spent exactly 1.000000 USDC");
    assert(worker1 === 995000n, "worker received 0.995000 USDC (1 USDC - 0.005 USDC fee)");
    assert(fee1 === 5000n, "fee recipient received 0.005000 USDC");
    assert(escrow1 === 0n, "escrow holds nothing after acceptance");
    console.log("PASS  SIC two-role local Anvil flow complete.");
  } finally {
    await Promise.allSettled([poster.client.close(), worker.client.close()]);
  }
}

main().catch((err) => { console.error(err.stack || String(err)); process.exit(1); });
