create or replace function private.bridge_training_cleanup_batch(p_person uuid)
returns text[] language plpgsql security definer set search_path='' as $$
begin
 perform private.practicum_training_cleanup_preview(p_person);
 return array(select q.object_name from private.practicum_cohort_file_cleanup q
  where split_part(q.object_name,'/',1)=p_person::text and private.practicum_can_clean_cohort_file(q.object_name)
  order by q.object_name limit 100);
end $$;
revoke all on function private.bridge_training_cleanup_batch(uuid) from public,anon;
grant execute on function private.bridge_training_cleanup_batch(uuid) to authenticated;
create or replace function public.bridge_training_cleanup_batch(p_person uuid)
returns text[] language sql set search_path='' as $$ select private.bridge_training_cleanup_batch(p_person) $$;
revoke all on function public.bridge_training_cleanup_batch(uuid) from public,anon;
grant execute on function public.bridge_training_cleanup_batch(uuid) to authenticated;