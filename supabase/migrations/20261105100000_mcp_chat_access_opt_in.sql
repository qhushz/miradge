ALTER TABLE public.mcp_connections
  ADD COLUMN IF NOT EXISTS chat_read_only_enabled boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.mcp_connections.chat_read_only_enabled IS
  'Explicit owner opt-in allowing MIRADGE Chat to invoke tools that this MCP server currently annotates as read-only. MCP annotations are untrusted hints, not a security guarantee.';
