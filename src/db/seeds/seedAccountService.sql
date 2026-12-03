-- Which services each account has, matched by name. The (account_id, service_id)
-- pair is unique, so existing links are left alone.
insert into account_services (account_id, service_id)
select a.id, s.id
from (values
  ('Acme Corp',   'HVAC'),
  ('Acme Corp',   'Plumbing'),
  ('Acme Corp',   'Lawn Services'),
  ('Globex Inc',  'Exterior Painting'),
  ('Globex Inc',  'Tree Services'),
  ('Initech LLC', 'Flooring'),
  ('Initech LLC', 'Interior Painting'),
  ('Jane Doe',    'Garage Door'),
  ('John Smith',  'HVAC')
) as v(account_name, service_name)
join accounts a on a.name = v.account_name
join services s on s.name = v.service_name
on conflict on constraint account_services_unique do nothing;
