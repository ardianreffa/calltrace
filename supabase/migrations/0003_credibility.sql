-- Spam signals per call, read from the tweet as shown on x.com. Null = not known (e.g. seed rows).
-- text_hash is sha256 of the normalised tweet text (lowercased, links removed, spaces collapsed);
-- the text itself is never stored. The same hash under several handles marks copy-paste shilling.
alter table calls add column if not exists is_reply      boolean;
alter table calls add column if not exists cashtag_count integer;
alter table calls add column if not exists views         bigint;
alter table calls add column if not exists text_hash     text;
create index if not exists calls_text_hash_idx on calls (token_address, text_hash);
