alter table public.mcp_connections
  add column if not exists auth_header_name text;

alter table public.mcp_connections
  drop constraint if exists mcp_connections_auth_type_check;

alter table public.mcp_connections
  add constraint mcp_connections_auth_type_check
  check (auth_type in ('none','bearer','header'));
