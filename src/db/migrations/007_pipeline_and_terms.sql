-- 007: sales pipeline for customers, trade services, and account terms.
--
-- Customers are now the sales pipeline: lead -> opportunity -> converted. Converting an
-- opportunity creates an account (see customers.service.ts) and links it here.
-- Existing rows: 'active' becomes 'opportunity', 'past_customer' goes back to 'lead'.
--
-- Services are now the trades the business offers.
--
-- Accounts get a contract term: status (new / renewed / expired) and start/end dates.
-- The API reports an account as 'expired' once end_date has passed, whatever is stored.

ALTER TABLE customers DROP CONSTRAINT customers_status_check;
UPDATE customers SET status = 'opportunity' WHERE status = 'active';
UPDATE customers SET status = 'lead' WHERE status = 'past_customer';
ALTER TABLE customers ADD CONSTRAINT customers_status_check
  CHECK (status IN ('lead', 'opportunity', 'converted'));

ALTER TABLE customers DROP CONSTRAINT customers_service_check;
ALTER TABLE customers ADD CONSTRAINT customers_service_check
  CHECK (service IN ('hvac', 'garage_door', 'painting_interior', 'painting_exterior',
                     'plumbing', 'flooring', 'tree', 'lawn'));

-- The account a converted customer became. If that account is deleted later, the link
-- is cleared and the customer stays 'converted' as a record of the sale.
ALTER TABLE customers
  ADD COLUMN account_id   BIGINT REFERENCES accounts (id) ON DELETE SET NULL,
  ADD COLUMN converted_at TIMESTAMPTZ;

CREATE INDEX customers_account_id_idx ON customers (account_id);

ALTER TABLE accounts
  ADD COLUMN status     TEXT NOT NULL DEFAULT 'new'
                        CHECK (status IN ('new', 'renewed', 'expired')),
  ADD COLUMN start_date DATE,
  ADD COLUMN end_date   DATE,
  ADD CONSTRAINT accounts_term_order CHECK (end_date IS NULL OR start_date IS NULL
                                            OR end_date >= start_date);
