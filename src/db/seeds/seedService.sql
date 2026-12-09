-- Service catalog: the trades the business offers. services.name is unique, so existing
-- services are left alone. Names must match src/lib/trades.ts, which converted leads use
-- to pick their service.
insert into services (name, description, price) values
  ('HVAC',              'Furnace and AC install, repair and seasonal tune-ups',   189.00),
  ('Garage Door',       'Door, opener and spring install and repair',             149.00),
  ('Interior Painting', 'Walls, ceilings and trim, per room',                     450.00),
  ('Exterior Painting', 'Siding, trim and decks, prep and two coats',            2400.00),
  ('Plumbing',          'Leaks, fixtures, water heaters and drain cleaning',      125.00),
  ('Flooring',          'Hardwood, LVP, tile and carpet install, per room',       850.00),
  ('Tree Services',     'Trimming, removal and stump grinding',                   350.00),
  ('Lawn Services',     'Weekly mowing, edging and seasonal cleanup, per visit',   45.00)
on conflict (company_id, name) do nothing;
