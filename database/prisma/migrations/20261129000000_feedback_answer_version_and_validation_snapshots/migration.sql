-- ==============================================================================
-- FeedbackHub Phase 7.1 Final Hardening Migration:
-- Question Version and Validation Rules Snapshots
-- ==============================================================================

-- FeedbackAnswer: Add version and validation snapshots to preserve historical interpretation
ALTER TABLE "FeedbackAnswer" ADD COLUMN IF NOT EXISTS "questionVersionSnapshot" INTEGER;
ALTER TABLE "FeedbackAnswer" ADD COLUMN IF NOT EXISTS "validationRulesSnapshot" JSONB;
