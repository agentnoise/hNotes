/**
 * §72 — the read-only MCP server's address and a client config for it.
 * The endpoint is same-origin (`/api/v1/mcp`, proxied like the rest of the
 * API); `?workspace=` pins the workspace so a client keeps reading the same
 * one whatever the app has open.
 */

export const MCP_KEY_PLACEHOLDER = '<your API key>';

export function mcpUrl(origin: string, workspaceName?: string | null): string {
  const base = `${origin.replace(/\/+$/, '')}/api/v1/mcp`;
  const name = workspaceName?.trim();
  return name ? `${base}?workspace=${encodeURIComponent(name)}` : base;
}

/** The `mcpServers` JSON most MCP clients accept for a remote HTTP server. */
export function mcpClientConfig(url: string, key: string = MCP_KEY_PLACEHOLDER): string {
  return JSON.stringify(
    {
      mcpServers: {
        hnotes: {
          type: 'http',
          url,
          headers: { Authorization: `Bearer ${key}` },
        },
      },
    },
    null,
    2,
  );
}
