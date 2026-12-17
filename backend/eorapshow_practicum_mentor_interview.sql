-- Add an optional learner-authored record of verbal mentoring.
-- Existing field order, required flags, drafts, versions, review history and permissions remain intact.
update private.practicum_templates
set fields = fields || jsonb_build_array(jsonb_build_object(
  'key','mentor_interview',
  'label','지도자 면담 및 피드백 기록 (실습생 작성)',
  'required',false
))
where code='diary'
  and not exists(select 1 from jsonb_array_elements(fields) as f
    where f->>'key'='mentor_interview');
