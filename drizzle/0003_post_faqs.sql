-- Optional FAQ content for the external publication contract.
--
-- Nullable, and deliberately no backfill: a post published before this column
-- existed stays NULL and renders its page exactly as it did. A post gains FAQs
-- only when a publish carries them or an approved edit replaces them. The
-- publish and edit routes validate the list, so the column never holds a
-- question with no answer.
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "faqs" jsonb;
