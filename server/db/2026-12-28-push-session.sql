-- Bind each Web Push subscription to the sign-in (RefreshToken."sessionId") that
-- registered it, so a device stops receiving pushes when ITS session ends.
-- Additive and nullable: existing rows keep the per-user rule until the device's
-- next page load re-sends its subscription and fills this in. Idempotent.
ALTER TABLE "PushSubscription" ADD COLUMN IF NOT EXISTS "sessionId" TEXT;
