-- Org RBAC: organization-defined roles that decide which features a USER may use.
-- Additive and idempotent. A USER with no role (every existing account) resolves to
-- the org's default role, or the built-in default when the org has none — which
-- grants exactly what USERs could do before, minus raising tickets.
CREATE TABLE IF NOT EXISTS "OrgRole" (
  "id"          TEXT         NOT NULL,
  "customerId"  TEXT         NOT NULL,
  "name"        TEXT         NOT NULL,
  "description" TEXT,
  "permissions" TEXT[]       NOT NULL DEFAULT ARRAY[]::TEXT[],
  "isDefault"   BOOLEAN      NOT NULL DEFAULT FALSE,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrgRole_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrgRole_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "OrgRole_customerId_name_key" ON "OrgRole"("customerId", "name");
CREATE INDEX IF NOT EXISTS "OrgRole_customerId_idx" ON "OrgRole"("customerId");
-- At most one default role per organization.
CREATE UNIQUE INDEX IF NOT EXISTS "OrgRole_one_default_per_org" ON "OrgRole"("customerId") WHERE "isDefault";

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "orgRoleId" TEXT;
DO $$ BEGIN
  ALTER TABLE "User" ADD CONSTRAINT "User_orgRoleId_fkey"
    FOREIGN KEY ("orgRoleId") REFERENCES "OrgRole"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "User_orgRoleId_idx" ON "User"("orgRoleId");

-- Rollback (manual): ALTER TABLE "User" DROP COLUMN "orgRoleId"; DROP TABLE "OrgRole";
