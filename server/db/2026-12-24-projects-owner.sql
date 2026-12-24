-- ============================================================================
-- 2026-12-24-projects-owner.sql — per-organization project ownership
-- ----------------------------------------------------------------------------
-- The shared client store (b2b_ticket) holds every organization's projects, and
-- Projects carried no owner, so any ORG_ADMIN could rename or delete a project
-- another organization files tickets under (security audit 2026-12-24, F-02).
--
-- "ownerCustomerId" is the MAIN-database Customer.id of the organization that owns
-- the project. NULL = a shared project: visible to every organization, changeable
-- only by platform staff. Existing rows stay NULL (shared) — the safe default.
--
-- APPLY TO BOTH TICKET STORES, and to their test databases (provision.sh does the
-- live ones). Safe to re-run: IF NOT EXISTS converges. Rollback (contract step):
--   DROP INDEX IF EXISTS "Projects_ownerCustomerId_idx";
--   ALTER TABLE "Projects" DROP COLUMN IF EXISTS "ownerCustomerId";
-- ============================================================================

ALTER TABLE "Projects" ADD COLUMN IF NOT EXISTS "ownerCustomerId" VARCHAR(255);
CREATE INDEX IF NOT EXISTS "Projects_ownerCustomerId_idx" ON "Projects"("ownerCustomerId");
