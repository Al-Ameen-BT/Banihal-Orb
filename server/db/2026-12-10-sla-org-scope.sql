-- Per-organization SLA scoping (NULL = global fallback SLA).
ALTER TABLE "SLAs" ADD COLUMN IF NOT EXISTS "customerId" VARCHAR(255);
CREATE INDEX IF NOT EXISTS "SLAs_customerId_idx" ON "SLAs"("customerId");
