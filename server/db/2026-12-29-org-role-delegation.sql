-- Per-org switch, set by platform staff: may this org's admins put their members on
-- one of the org's (platform-defined) roles? Additive, default off; drop the column to revert.
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "orgAdminsAssignRoles" BOOLEAN NOT NULL DEFAULT false;
