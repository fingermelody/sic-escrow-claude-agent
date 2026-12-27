#!/usr/bin/env bash
# One command: clone pinned SIC upstream, start local Anvil, deploy MockUSDC +
# SICEscrow, run the Claude Agent SDK-compatible two-role MCP demo, stop Anvil.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

SIC_REF="834b12def092c0008672f57defca35391e0a1e04"
UPSTREAM="${SIC_ESCROW_DIR:-$ROOT/.cache/sic-escrow}"
PORT="${SIC_DEMO_PORT:-18545}"
RPC="http://127.0.0.1:${PORT}"
ANVIL_DEPLOYER_KEY="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"

if [[ -d "${HOME}/.foundry/bin" ]]; then export PATH="${HOME}/.foundry/bin:${PATH}"; fi

for cmd in node npm git forge anvil cast; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Missing $cmd. Install Node 20+ and Foundry (https://book.getfoundry.sh/getting-started/installation)." >&2; exit 1; }
done

if [[ ! -d "$ROOT/node_modules" ]]; then
  echo "Installing integration dependencies"
  npm install --no-audit --no-fund
fi
if [[ ! -d "$UPSTREAM/.git" ]]; then
  echo "Cloning pinned SIC upstream"
  mkdir -p "$(dirname "$UPSTREAM")"
  git clone --quiet https://github.com/siccfo/sic-escrow.git "$UPSTREAM"
fi
git -C "$UPSTREAM" checkout --quiet "$SIC_REF"
if [[ ! -d "$UPSTREAM/sdk/node_modules" ]]; then
  echo "Installing SIC SDK dependencies"
  npm install --prefix "$UPSTREAM/sdk" --no-audit --no-fund
fi
if [[ ! -d "$UPSTREAM/lib/forge-std" || ! -d "$UPSTREAM/lib/openzeppelin-contracts" ]]; then
  echo "Installing pinned Foundry dependencies"
  (cd "$UPSTREAM" && forge install --no-git foundry-rs/forge-std@v1.11.0 OpenZeppelin/openzeppelin-contracts@v5.3.0)
fi

if timeout 1 bash -c "echo >/dev/tcp/127.0.0.1/${PORT}" 2>/dev/null; then
  echo "Port ${PORT} is in use. Set SIC_DEMO_PORT to an unused port." >&2
  exit 1
fi

mkdir -p "$ROOT/.cache"
ANVIL_PID=""
cleanup() {
  if [[ -n "${ANVIL_PID}" ]] && kill -0 "${ANVIL_PID}" 2>/dev/null; then
    kill "${ANVIL_PID}" 2>/dev/null || true
    wait "${ANVIL_PID}" 2>/dev/null || true
  fi
}
trap cleanup EXIT

echo "Starting local Anvil on ${RPC}"
anvil --host 127.0.0.1 --port "${PORT}" --chain-id 31337 --silent > "$ROOT/.cache/anvil.log" 2>&1 &
ANVIL_PID=$!
for _ in $(seq 1 50); do cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 && break; sleep 0.1; done
cast chain-id --rpc-url "$RPC" >/dev/null 2>&1 || { echo "Anvil did not start" >&2; cat "$ROOT/.cache/anvil.log" >&2; exit 1; }

echo "Deploying local MockUSDC + SICEscrow (upstream pinned contract)"
(cd "$UPSTREAM" && PRIVATE_KEY="$ANVIL_DEPLOYER_KEY" forge script script/DeployLocal.s.sol:DeployLocal --rpc-url "$RPC" --broadcast --non-interactive > "$ROOT/.cache/deploy.log" 2>&1)
grep -E 'Deployed contracts|MockUSDC|SICEscrow|ONCHAIN EXECUTION' "$ROOT/.cache/deploy.log" | tail -10 || true

export SIC_RPC_URL="$RPC"
export SIC_BROADCAST_JSON="$UPSTREAM/broadcast/DeployLocal.s.sol/31337/run-latest.json"
node "$ROOT/src/demo.mjs"
