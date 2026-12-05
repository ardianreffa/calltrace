-- Calltrace initial schema.
-- RLS is on for every table with no policies, so the anon key can read or write nothing.
-- Only the backend, using the service role key from env, touches these tables.

create table if not exists calls (
  id              bigint generated always as identity primary key,
  tweet_id        text        not null unique,
  handle          text        not null,          -- X handle without @
  tweet_text_hash text,                          -- sha256(handle + text + created_at), when known
  token_address   text        not null,
  pool_address    text,
  tweeted_at      timestamptz not null,
  price_at_tweet  numeric,
  memo_signature  text,                          -- Solana tx signature when recorded on-chain
  memo_verified   boolean     not null default false,
  source          text        not null default 'seed' check (source in ('seed', 'user', 'sighting')),
  created_at      timestamptz not null default now()
);
create index if not exists calls_token_time_idx on calls (token_address, tweeted_at);
create index if not exists calls_handle_idx on calls (lower(handle));

create table if not exists kol_wallets (
  id          bigint generated always as identity primary key,
  handle      text not null,
  wallet      text not null,
  source_url  text not null,                     -- public evidence that this wallet belongs to the handle
  added_at    timestamptz not null default now(),
  unique (handle, wallet)
);
create index if not exists kol_wallets_handle_idx on kol_wallets (lower(handle));

create table if not exists tokens_cache (
  token_address text primary key,
  payload       jsonb       not null,
  fetched_at    timestamptz not null default now()
);

alter table calls        enable row level security;
alter table kol_wallets  enable row level security;
alter table tokens_cache enable row level security;
