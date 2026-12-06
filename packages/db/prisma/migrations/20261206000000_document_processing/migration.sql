-- Doc-worker queue fields on documents (D-083) and preview count (D-086).
-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "claimed_at" TIMESTAMPTZ(3),
ADD COLUMN     "preview_count" INTEGER,
ADD COLUMN     "uploaded_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "documents_scan_status_uploaded_at_idx" ON "documents"("scan_status", "uploaded_at");

