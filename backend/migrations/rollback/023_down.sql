-- Reverses 023_rate_limits.sql. The limits go back to being counted per server instance.
begin;
drop function if exists reset_token_try(bigint);
drop function if exists rate_limit_clear(text);
drop function if exists rate_limit_miss(text);
drop function if exists rate_limit_hit(text, integer);
alter table password_reset_tokens drop column if exists attempts;
drop table if exists rate_limits;
commit;
