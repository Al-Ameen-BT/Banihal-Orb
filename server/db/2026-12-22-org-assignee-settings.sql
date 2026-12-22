-- Per-organisation control, set by platform administrators, over the Assignee list that
-- organisation admins see. No row = everything visible (the previous behaviour).
CREATE TABLE IF NOT EXISTS "OrgAssigneeSetting" (
  "customerId"     TEXT         NOT NULL,
  "escalateOption" BOOLEAN      NOT NULL DEFAULT TRUE,
  "hiddenEmails"   TEXT[]       NOT NULL DEFAULT ARRAY[]::TEXT[],
  "updatedById"    TEXT,
  "updatedAt"      TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OrgAssigneeSetting_pkey" PRIMARY KEY ("customerId"),
  CONSTRAINT "OrgAssigneeSetting_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE CASCADE
);
