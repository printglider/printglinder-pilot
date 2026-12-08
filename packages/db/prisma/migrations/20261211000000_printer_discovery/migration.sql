-- Block 8: printer discovery from the admin (docs/decisiones/gateway-conector.md and admin.md, D-129 to D-134).
-- Generated with `prisma migrate diff` from the previous schema; comments added by hand.

-- The last discovery the admin asked each agent for (D-131). Only the last one is kept, no history.
-- edge_agents already has tenant_id and its RLS policy (20261201000100_rls), so nothing to add there.
ALTER TABLE "edge_agents" ADD COLUMN     "discovered_at" TIMESTAMPTZ(3),
ADD COLUMN     "discovery_id" UUID,
ADD COLUMN     "discovery_probe" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "discovery_requested_at" TIMESTAMPTZ(3),
ADD COLUMN     "discovery_result" JSONB,
ADD COLUMN     "discovery_sent_at" TIMESTAMPTZ(3);

-- A printer may exist without a device: created in the admin, linked later (D-131).
-- device_uuid: IPP printer-uuid of the linked device (D-130). The uuid type validates and lowercases it.
ALTER TABLE "printers" ADD COLUMN     "device_uuid" UUID,
ALTER COLUMN "ipp_uri" DROP NOT NULL;

-- One device, one printer per shop. NULLs never collide, so any number of printers can be unlinked.
CREATE UNIQUE INDEX "printers_tenant_id_device_uuid_key" ON "printers"("tenant_id", "device_uuid");
