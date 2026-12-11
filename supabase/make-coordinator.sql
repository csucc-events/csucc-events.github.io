-- Makes one existing login a coordinator. Change the name and the email to yours, then Run.
-- The login must already exist (Authentication > Users > Add user).
insert into public.staff (user_id, full_name, email, role)
select id, 'Your Name', email, 'coordinator' from auth.users where email = 'your.email@example.com'
on conflict (user_id) do update set role = 'coordinator';
