-- Test pages printed from the admin (docs/decisiones/admin.md, D-149).
-- Generated with `prisma migrate diff` from the previous schema; comments added by hand.

-- A test page is an order the shop sends to its own printer: no customer, no quote and no payment. The flag keeps it
-- out of anything that counts sales. orders already has tenant_id and its RLS policy (20261201000100_rls), and the
-- grants are per table (docker/postgres/init.sql), so nothing else to add.
ALTER TABLE "orders" ADD COLUMN     "is_test" BOOLEAN NOT NULL DEFAULT false;
