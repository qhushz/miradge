-- Record the legal document version associated with the user's latest explicit acceptance.
alter table public.profiles
  add column if not exists legal_documents_version text;

comment on column public.profiles.legal_documents_version is
  'Version identifier for the Terms, Privacy Policy and Refund Policy most recently accepted by the account.';
