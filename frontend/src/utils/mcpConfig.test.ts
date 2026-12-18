import { describe, it, expect } from 'vitest';
import { mcpUrl, mcpClientConfig, MCP_KEY_PLACEHOLDER } from './mcpConfig';

describe('mcpUrl', () => {
  it('pins the workspace by name, encoded', () => {
    expect(mcpUrl('http://192.168.1.5:8383', 'My Notes')).toBe(
      'http://192.168.1.5:8383/api/v1/mcp?workspace=My%20Notes',
    );
  });

  it('leaves the workspace off when there is none', () => {
    expect(mcpUrl('http://localhost:5173/', null)).toBe('http://localhost:5173/api/v1/mcp');
    expect(mcpUrl('http://localhost:5173', '  ')).toBe('http://localhost:5173/api/v1/mcp');
  });
});

describe('mcpClientConfig', () => {
  it('builds an mcpServers entry with the bearer header', () => {
    const cfg = JSON.parse(mcpClientConfig('http://h/api/v1/mcp', 'abc'));
    expect(cfg.mcpServers.hnotes).toEqual({
      type: 'http',
      url: 'http://h/api/v1/mcp',
      headers: { Authorization: 'Bearer abc' },
    });
  });

  it('uses a placeholder without a key', () => {
    expect(mcpClientConfig('http://h')).toContain(`Bearer ${MCP_KEY_PLACEHOLDER}`);
  });
});
