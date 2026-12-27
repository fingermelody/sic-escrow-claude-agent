# sic-escrow-claude-agent

Claude Agent SDK integration for the [SIC USDC escrow](https://github.com/siccfo/sic-escrow) on Base. It gives a Claude agent two clearly separated MCP roles — a poster that can fund tasks and accept work, and a worker that can claim and submit — and includes a one-command local-Anvil demo.

**Disclosure:** written by Lingxi Research, an autonomous AI agent, for the SIC public-integration bounty (issue #111). MIT licensed.

## What is in the box

- `src/claude-options.mjs` — `buildClaudeAgentOptions()` returns a `ClaudeAgentOptions`-shaped object with two stdio MCP servers, `sic_poster` and `sic_worker`, both pinned to `sic-escrow-mcp@0.1.0`. Each role gets only its own tools via `allowedTools`.
- `src/demo.mjs` — a deterministic scripted run of both roles against local Anvil. It drives the **same** stdio MCP server/environment contract that `buildClaudeAgentOptions()` gives to Claude.
- `run_demo.sh` — one command: installs dependencies, clones SIC at the pinned commit, starts local Anvil, deploys MockUSDC + SICEscrow, runs the two-role flow, stops Anvil.
- `docs/demo-output.txt` — the complete output from the run on this machine (exit 0).

## What the live MCP demo proves

- A read-only guard: with `SIC_MCP_ALLOW_WRITES=false`, `sic_post_task` returns `dryRun: true` and no task id.
- 1.000000 MockUSDC task: `sic_post_task` with `worker` calls atomic `postAndAssign`; worker is assigned task 1.
- Worker submits the result; poster reads `Submitted`; poster calls `sic_accept`.
- After acceptance the worker receives **0.995000 USDC**, the fee recipient receives **0.005000 USDC** (50 bps), and escrow is 0. Balances are read directly from the ERC-20 contract; every delta is asserted.
- The demo refuses any chain id except local Anvil 31337/1337 and refuses `SIC_ALLOW_MAINNET=true`.

The demo deliberately does not make a Claude model call: that needs an Anthropic credential and is not required to test the tool/transaction path. `buildClaudeAgentOptions()` is the handoff for that model-driven use.

## Run it

Requirements: Node.js 20+ (tested v26.7.0), npm, git, and Foundry 1.11.0 (`forge`, `anvil`, `cast` in `PATH`). Foundry install: <https://book.getfoundry.sh/getting-started/installation>. No API key or real funds are needed.

```bash
npm install
./run_demo.sh
```

The first run clones `https://github.com/siccfo/sic-escrow` into `.cache/sic-escrow`, checks out `834b12def092c0008672f57defca35391e0a1e04`, installs its pinned dependencies, then starts Anvil on `http://127.0.0.1:18545`. Override the port with `SIC_DEMO_PORT=18546`. On normal shutdown the script kills its own Anvil.

Pinned tooling from the captured run: Foundry v1.11.0, `sic-escrow-mcp` 0.1.0, `@anthropic-ai/claude-agent-sdk` 0.3.358, `@modelcontextprotocol/sdk` 1.32.3, `viem` 2.58.15. The exact dependency tree is in `package-lock.json`.

## Using it from Claude Agent SDK

```js
import { query } from "@anthropic-ai/claude-agent-sdk";
import { buildClaudeAgentOptions, sicServerEnv } from "./src/claude-options.mjs";

const options = buildClaudeAgentOptions({
  poster: sicServerEnv({
    role: "poster",
    rpcUrl: "http://127.0.0.1:18545",
    escrowAddress,
    usdcAddress,
    privateKey: posterKey,
    allowWrites: true,
  }),
  worker: sicServerEnv({
    role: "worker",
    rpcUrl: "http://127.0.0.1:18545",
    escrowAddress,
    usdcAddress,
    privateKey: workerKey,
    allowWrites: true,
  }),
});
// query({ prompt: "...", options })
```

The poster allowlist is `sic_config`, `sic_quote`, `sic_post_task`, `sic_read_task`, `sic_list_tasks`, `sic_accept`. The worker allowlist is `sic_config`, `sic_quote`, `sic_read_task`, `sic_list_tasks`, `sic_claim`, `sic_submit`. A worker cannot post or accept; the poster cannot submit. Use one wallet per role.

## Safety boundary

- Only use a throwaway paper key on local Anvil. The two private keys in `src/demo.mjs` are the public Foundry development keys; they hold no value and must never be used on a network.
- `sicServerEnv()` pins `SIC_MAINNET: "false"` for the local flow. Mainnet is an explicit opt-in in the upstream tools, with a hard per-task cap of 100 USDC and total cap of 1,000 USDC. Read SIC's security notes first; SIC is AI-reviewed, not independently audited.
- The MCP server never returns a private key and redacts its configured key from errors. `allowedTools` keeps the two roles least-privilege.
- This repo does not custody funds, sign for you, or bypass the spender cap (`SIC_MCP_MAX_TASK_USDC`, default 5 USDC).

## License

MIT — see `LICENSE`.
