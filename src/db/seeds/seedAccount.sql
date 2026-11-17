-- Accounts. Skips any account whose name already exists, so it is safe to run twice.
insert into accounts (is_business, name, address_1, address_2, city, state, zipcode,
  status, start_date, end_date)
select v.is_business, v.name, v.address_1, v.address_2, v.city, v.state, v.zipcode,
  v.status, v.start_date::date, v.end_date::date
from (values
  (true,  'Acme Corp',   '100 Main St',  'Suite 200', 'Phoenix', 'AZ', '85001', 'new',     '2026-09-01', '2027-08-31'),
  (true,  'Globex Inc',  '200 Oak Ave',  null,        'Austin',  'TX', '73301', 'renewed', '2026-03-01', '2027-02-28'),
  (true,  'Initech LLC', '450 Elm Blvd', 'Floor 3',   'Dallas',  'TX', '75201', 'expired', '2025-07-01', '2026-06-30'),
  (false, 'Jane Doe',    '300 Pine Rd',  null,        'Denver',  'CO', '80201', 'new',     '2026-10-15', '2027-10-14'),
  (false, 'John Smith',  '12 Cedar Ln',  'Apt 4B',    'Seattle', 'WA', '98101', 'renewed', '2026-01-01', '2026-12-31')
) as v(is_business, name, address_1, address_2, city, state, zipcode, status, start_date, end_date)
where not exists (select 1 from accounts a where a.name = v.name);

-- Seed accounts created before 007 added terms have none yet: give them one.
-- Only fills accounts with no term, so it never overwrites real dates.
update accounts a
set status = v.status, start_date = v.start_date::date, end_date = v.end_date::date
from (values
  ('Acme Corp',   'new',     '2026-09-01', '2027-08-31'),
  ('Globex Inc',  'renewed', '2026-03-01', '2027-02-28'),
  ('Initech LLC', 'expired', '2025-07-01', '2026-06-30'),
  ('Jane Doe',    'new',     '2026-10-15', '2027-10-14'),
  ('John Smith',  'renewed', '2026-01-01', '2026-12-31')
) as v(name, status, start_date, end_date)
where a.name = v.name and a.start_date is null and a.end_date is null;
