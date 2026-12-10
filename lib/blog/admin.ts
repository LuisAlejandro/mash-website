import { and, desc, eq, sql } from "drizzle-orm";

import type { PostFaq } from "@/lib/blog/types";
import { db, posts, type NewPost, type Post } from "@/lib/db";

function requireDb() {
  if (!db) {
    throw new Error(
      'Blog database is unavailable. FEATURE_BLOG must be "1" and DATABASE_URL set.'
    );
  }
  return db;
}

export type AdminPostInput = {
  title: string;
  slug: string;
  body: string;
  category?: string | null;
  status?: "draft" | "published";
  /**
   * Omitted by the admin form, which has no FAQ field: undefined leaves the
   * stored list alone, so an admin body edit cannot silently drop FAQs that an
   * external edit published. An empty list clears the column.
   */
  faqs?: PostFaq[] | null;
};

/**
 * Normalize a slug here rather than trusting the form: the same slug has to
 * survive a URL, a revalidate call, and a cache tag, and the admin field only
 * suggests the shape. Exported so the publish API looks a post up by the same
 * slug the writes will store.
 */
export function normalizeSlug(slug: string): string {
  return slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function validate(input: AdminPostInput): { title: string; slug: string } {
  const slug = normalizeSlug(input.slug);
  if (!slug) {
    throw new Error("Slug is required");
  }
  const title = input.title.trim();
  if (!title) {
    throw new Error("Title is required");
  }
  return { title, slug };
}

/** An empty list is stored as SQL NULL, so "no FAQ" has one representation. */
function storedFaqs(faqs: PostFaq[] | null | undefined): PostFaq[] | null {
  if (!faqs || faqs.length === 0) {
    return null;
  }
  return faqs.map(({ question, answer }) => ({
    question: question.trim(),
    answer: answer.trim(),
  }));
}

/** Every post, drafts included. Admin surfaces only. */
export async function listAllPosts(): Promise<Post[]> {
  return requireDb().select().from(posts).orderBy(desc(posts.updatedAt));
}

export async function getPostById(id: string): Promise<Post | null> {
  const rows = await requireDb()
    .select()
    .from(posts)
    .where(eq(posts.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/** The published post an external edit addresses; drafts are not editable. */
export async function getPublishedPostBySlug(
  slug: string
): Promise<Post | null> {
  const rows = await requireDb()
    .select()
    .from(posts)
    .where(
      and(eq(posts.slug, normalizeSlug(slug)), eq(posts.status, "published"))
    )
    .limit(1);
  return rows[0] ?? null;
}

export type RevisionedPostUpdate =
  | { outcome: "updated"; post: Post }
  | { outcome: "conflict"; post: Post }
  | { outcome: "missing" };

/**
 * Replace the body, and optionally the FAQs, of one published post only if it
 * is still at the revision the caller read.
 *
 * The comparison and the write are one statement, so a writer that lands
 * between them cannot be overwritten, and a stale revision changes neither
 * column. The trigger from the migration bumps `revision`, which means this
 * covers the admin form, the admin actions, and the publish endpoint without
 * any of them having to cooperate.
 *
 * `faqs` undefined leaves the stored list untouched; `null` clears it.
 */
export async function updatePostIfRevision(input: {
  slug: string;
  expectedRevision: number;
  body: string;
  faqs?: PostFaq[] | null;
}): Promise<RevisionedPostUpdate> {
  const slug = normalizeSlug(input.slug);
  const faqs = input.faqs === undefined ? undefined : storedFaqs(input.faqs);
  const faqAssignment =
    faqs === undefined
      ? sql.empty()
      : sql`, "faqs" = ${faqs === null ? null : JSON.stringify(faqs)}::jsonb`;
  const result = await requireDb().execute(sql`
    UPDATE "posts"
    SET "body" = ${input.body}${faqAssignment}
    WHERE "slug" = ${slug}
      AND "status" = 'published'
      AND "revision" = ${input.expectedRevision}
    RETURNING "id"
  `);
  const rows =
    (result as unknown as { rows?: Record<string, unknown>[] }).rows ?? [];
  if (rows.length > 0) {
    const post = await getPostBySlug(slug);
    if (!post) {
      return { outcome: "missing" };
    }
    return { outcome: "updated", post };
  }
  const current = await getPublishedPostBySlug(slug);
  return current
    ? { outcome: "conflict", post: current }
    : { outcome: "missing" };
}

/** The post a publish would replace, drafts included. */
export async function getPostBySlug(slug: string): Promise<Post | null> {
  const rows = await requireDb()
    .select()
    .from(posts)
    .where(eq(posts.slug, normalizeSlug(slug)))
    .limit(1);
  return rows[0] ?? null;
}

export async function createPost(input: AdminPostInput): Promise<Post> {
  const { title, slug } = validate(input);

  const values: NewPost = {
    title,
    slug,
    body: input.body,
    category: input.category?.trim() || null,
    status: input.status ?? "draft",
    faqs: storedFaqs(input.faqs),
  };

  const rows = await requireDb().insert(posts).values(values).returning();
  const post = rows[0];
  if (!post) {
    throw new Error("Failed to create post");
  }
  return post;
}

export async function updatePost(
  id: string,
  input: AdminPostInput
): Promise<Post> {
  const { title, slug } = validate(input);

  const rows = await requireDb()
    .update(posts)
    .set({
      title,
      slug,
      body: input.body,
      category: input.category?.trim() || null,
      status: input.status ?? "draft",
      ...(input.faqs === undefined ? {} : { faqs: storedFaqs(input.faqs) }),
      updatedAt: new Date(),
    })
    .where(eq(posts.id, id))
    .returning();

  const post = rows[0];
  if (!post) {
    throw new Error("Post not found");
  }
  return post;
}

export async function setPostStatus(
  id: string,
  status: "draft" | "published"
): Promise<Post> {
  const rows = await requireDb()
    .update(posts)
    .set({ status, updatedAt: new Date() })
    .where(eq(posts.id, id))
    .returning();

  const post = rows[0];
  if (!post) {
    throw new Error("Post not found");
  }
  return post;
}

export async function deletePost(id: string): Promise<Post | null> {
  const rows = await requireDb()
    .delete(posts)
    .where(eq(posts.id, id))
    .returning();
  return rows[0] ?? null;
}
