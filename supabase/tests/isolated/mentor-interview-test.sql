\set ON_ERROR_STOP on
begin;
create schema private;
create table private.practicum_templates(code text primary key,title text not null,fields jsonb not null);
insert into private.practicum_templates values
 ('diary','실습일지','[{"key":"goal","label":"목표","required":true},{"key":"next","label":"다음 계획","required":false}]'),
 ('institution','기관 운영분석 보고서','[{"key":"overview","label":"개요","required":true}]');
\ir eorapshow_practicum_mentor_interview.sql
\ir eorapshow_practicum_mentor_interview.sql
do $$
declare f jsonb;
begin
 select fields into f from private.practicum_templates where code='diary';
 if jsonb_array_length(f)<>3 or f->0 <> '{"key":"goal","label":"목표","required":true}'::jsonb
    or f->1 <> '{"key":"next","label":"다음 계획","required":false}'::jsonb
    or f->2 <> '{"key":"mentor_interview","label":"지도자 면담 및 피드백 기록 (실습생 작성)","required":false}'::jsonb
 then raise exception 'diary template mutation or non-idempotence'; end if;
 if (select fields from private.practicum_templates where code='institution') <>
  '[{"key":"overview","label":"개요","required":true}]'::jsonb
 then raise exception 'report template changed'; end if;
end;
$$;
rollback;
