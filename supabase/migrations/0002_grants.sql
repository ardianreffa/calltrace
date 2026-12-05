-- Grants for the backend's service role.
-- Projects created with "auto-grant" off give new tables no privileges, so even the service
-- role gets 42501 (permission denied). The anon and authenticated roles get nothing: RLS stays on
-- with no policies, and only the backend (service role key from env) reads or writes.

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Tables added by later migrations get the same grants automatically.
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
