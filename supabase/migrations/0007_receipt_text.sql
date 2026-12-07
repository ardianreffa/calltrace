-- Receipt snapshot: the tweet text as X served it when the receipt was saved, kept only when its
-- sha256 (normalised text) matches the txt= field in the on-chain memo.
alter table receipts add column if not exists tweet_text text;
alter table receipts add column if not exists text_sha256 text;
