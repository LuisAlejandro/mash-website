-- Optimistic concurrency for the blog edit contract.
--
-- The revision lives in the database and is bumped by a trigger, so every
-- writer (admin form, admin actions, publish endpoint) advances it without
-- having to remember to. A conditional write compares it in the same statement
-- that updates the row, which is what makes a stale edit impossible.
ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "revision" integer DEFAULT 0 NOT NULL;

CREATE OR REPLACE FUNCTION "bump_post_revision"() RETURNS trigger AS $$
BEGIN
	NEW."revision" := OLD."revision" + 1;
	NEW."updated_at" := now();
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "posts_bump_revision" ON "posts";
CREATE TRIGGER "posts_bump_revision"
	BEFORE UPDATE ON "posts"
	FOR EACH ROW EXECUTE FUNCTION "bump_post_revision"();
