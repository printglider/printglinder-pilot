-- Block 3 (agent gateway): job.dispatch needs the size of the sanitized PDF (D-095).
ALTER TABLE "documents" ADD COLUMN "clean_size_bytes" INTEGER;
