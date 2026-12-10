-- Add per-organization toggleable feature flags (opt-out list; empty = all enabled).
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "disabledFeatures" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
