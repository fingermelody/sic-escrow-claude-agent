// Claude Agent SDK options for SIC (sic-escrow-mcp) poster and worker roles.
// The only intentionally secret value is a throwaway local-Anvil private key.
// Never call buildClaudeAgentOptions with a mainnet key until you have read the
// SIC docs, set SIC_MAINNET=true explicitly, and reviewed the spend limits.

export const SIC_MCP_SPEC = "sic-escrow-mcp@0.1.0";

/** Environment for one SIC MCP stdio server. */
export function sicServerEnv({
  role,
  rpcUrl,
  escrowAddress,
  usdcAddress,
  privateKey,
  allowWrites = false,
  maxTaskUsdc = "5",
}) {
  if (!["poster", "worker"].includes(role)) throw new Error("role must be poster or worker");
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    SIC_RPC_URL: rpcUrl,
    SIC_ESCROW_ADDRESS: escrowAddress,
    SIC_USDC_ADDRESS: usdcAddress,
    SIC_MAINNET: "false",
    SIC_MCP_ALLOW_WRITES: allowWrites ? "true" : "false",
    SIC_MCP_MAX_TASK_USDC: String(maxTaskUsdc),
  };
  if (privateKey) env.SIC_PRIVATE_KEY = privateKey;
  return env;
}

/** A ClaudeAgentOptions fragment: two named stdio servers with least-privilege tools. */
export function buildClaudeAgentOptions({ poster, worker, model, maxTurns = 30 }) {
  return {
    mcpServers: {
      sic_poster: {
        type: "stdio",
        command: "npx",
        args: ["-y", SIC_MCP_SPEC],
        env: poster,
      },
      sic_worker: {
        type: "stdio",
        command: "npx",
        args: ["-y", SIC_MCP_SPEC],
        env: worker,
      },
    },
    // Claude Agent SDK prefixes MCP tools with mcp__<server>__<tool>.
    // The poster cannot submit; the worker cannot post or accept.
    allowedTools: [
      "mcp__sic_poster__sic_config",
      "mcp__sic_poster__sic_quote",
      "mcp__sic_poster__sic_post_task",
      "mcp__sic_poster__sic_read_task",
      "mcp__sic_poster__sic_list_tasks",
      "mcp__sic_poster__sic_accept",
      "mcp__sic_worker__sic_config",
      "mcp__sic_worker__sic_quote",
      "mcp__sic_worker__sic_read_task",
      "mcp__sic_worker__sic_list_tasks",
      "mcp__sic_worker__sic_claim",
      "mcp__sic_worker__sic_submit",
    ],
    permissionMode: "default",
    maxTurns,
    ...(model ? { model } : {}),
  };
}
