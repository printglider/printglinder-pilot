-- Block 4: payments (docs/decisiones/pagos.md, D-099 to D-104).

-- A fake provider for development and tests. The API refuses it in production (D-099).
ALTER TYPE "PaymentProvider" ADD VALUE 'FAKE';

-- The checkout's Idempotency-Key, one per payment attempt of an order (D-100).
-- No rows exist yet in any environment, so the column can be NOT NULL without a default.
ALTER TABLE "payments" ADD COLUMN "request_key" TEXT NOT NULL;
DROP INDEX "payments_order_id_idx";
CREATE UNIQUE INDEX "payments_order_id_request_key_key" ON "payments"("order_id", "request_key");

-- Outbox: retries with backoff and a lease for the relay (D-101).
ALTER TABLE "outbox_events" ADD COLUMN "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
DROP INDEX "outbox_events_published_at_created_at_idx";
CREATE INDEX "outbox_events_published_at_available_at_idx" ON "outbox_events"("published_at", "available_at");
