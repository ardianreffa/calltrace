-- Author check through X's public oEmbed: true = the handle wrote this tweet,
-- false = someone else did or it is deleted/private, null = not checked yet.
alter table calls add column if not exists verified boolean;
