-- One tweet can call several tokens ("$WIF and $BONK"): key calls on (tweet, token), not tweet alone.
alter table calls drop constraint if exists calls_tweet_id_key;
create unique index if not exists calls_tweet_token_key on calls (tweet_id, token_address);
