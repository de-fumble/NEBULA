-- Gives one Supabase login access to the admin dashboard.
-- First create the login: Supabase > Authentication > Users > Add user > Create new user
-- (tick "Auto Confirm User"). Then replace the email below and run this in the SQL Editor.
-- It should return one row. If it returns none, the email doesn't match a user yet.

insert into public.admins (user_id)
select id from auth.users where email = lower('you@example.com')
on conflict (user_id) do update set user_id = excluded.user_id
returning user_id;
