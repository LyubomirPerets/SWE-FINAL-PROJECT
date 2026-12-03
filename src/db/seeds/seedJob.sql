-- Sample jobs, dated relative to today so the schedule always has something coming up.
-- Matched to accounts by name and to the seed technician by email. An account that
-- already has a job for that trade is skipped, so this is safe to run twice.
insert into jobs (account_id, service_type, scheduled_at, assigned_to, status, notes)
select a.id, v.service_type, date_trunc('day', now()) + v.starts, u.id, v.status, v.notes
from (values
  ('Jane Doe',    'garage_door', interval '-2 days 9 hours',  true,  'completed',
   'Replaced both torsion springs. Door balanced.'),
  ('John Smith',  'hvac',        interval '1 day 10 hours',   true,  'scheduled',
   'Annual furnace check before winter.'),
  ('Acme Corp',   'plumbing',    interval '2 days 13 hours',  true,  'scheduled',
   'Leaking valve in the second-floor break room.'),
  ('Globex Inc',  'tree',        interval '4 days 8 hours',   false, 'scheduled',
   'Remove dead limb over the parking lot. Needs a two-person crew.'),
  ('Initech LLC', 'flooring',    interval '6 days 9 hours',   false, 'scheduled', null)
) as v(account_name, service_type, starts, assign, status, notes)
join accounts a on a.name = v.account_name
left join users u on v.assign and u.email = 'technician@example.com'
where not exists (
  select 1 from jobs j where j.account_id = a.id and j.service_type = v.service_type
);
