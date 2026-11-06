-- MIRADGE no longer offers remote MCP connectors. Remove the stored endpoints,
-- encrypted connector credentials, tool catalogs, and per-connector permissions.
drop table if exists public.mcp_connections cascade;
