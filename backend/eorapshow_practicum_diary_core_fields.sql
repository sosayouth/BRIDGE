-- A plan for a later practice day is optional, including on the final day.
update private.practicum_templates as t
set fields = (
  select jsonb_agg(
    case when item ->> 'key' = 'next'
      then jsonb_set(item, '{required}', 'false'::jsonb, false)
      else item
    end
    order by field_order
  )
  from jsonb_array_elements(t.fields) with ordinality as f(item, field_order)
)
where t.code = 'diary'
  and t.fields @> '[{"key":"next","required":true}]'::jsonb;
