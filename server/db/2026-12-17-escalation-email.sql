-- Extra mailbox told about every escalation; no row = the built-in default.
CREATE TABLE IF NOT EXISTS "EscalationMailSetting" (
  "id"          TEXT         NOT NULL DEFAULT 'default',
  "email"       TEXT         NOT NULL,
  "updatedById" TEXT,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EscalationMailSetting_pkey" PRIMARY KEY ("id")
);
