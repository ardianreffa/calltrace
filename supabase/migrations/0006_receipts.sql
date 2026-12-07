-- Solana receipts: a public tweet's call saved by a user as a Memo transaction on Solana.
-- The backend inserts a row only after reading the confirmed transaction from Solana.
create table if not exists receipts (
  sig text primary key,               -- Solana transaction signature
  tweet_id text not null,
  handle text not null,               -- tweet author as X reports it (oEmbed)
  token_address text not null,
  symbol text not null,
  mc_usd numeric,                     -- market cap (or FDV) at the tweet, from CoinGecko data
  tweeted_at timestamptz not null,    -- from the tweet id
  saver text not null,                -- wallet that signed and paid
  saved_at timestamptz not null,      -- block time
  memo text not null,
  created_at timestamptz not null default now()
);
create index if not exists receipts_tweet_idx on receipts (tweet_id, token_address);
create index if not exists receipts_handle_idx on receipts (lower(handle));
create index if not exists receipts_saved_idx on receipts (saved_at desc);

alter table receipts enable row level security;
grant select, insert, update, delete on receipts to service_role;
