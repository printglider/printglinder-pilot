-- Block 5: periodic sweeps (docs/decisiones/barridos.md, D-105 to D-110).

-- The PENDING-payments sweep looks for "status = PENDING AND created_at < ?" across every shop (D-107).
CREATE INDEX "payments_status_created_at_idx" ON "payments"("status", "created_at");
