-- Verification candidate only. Do not install as an automatic production migration.
revoke all privileges on table public.instructor_profiles, public.instructor_career_entries from anon;
revoke truncate, references, trigger, maintain on table public.instructor_profiles, public.instructor_career_entries from authenticated;
