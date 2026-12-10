import { NextRequest, NextResponse } from "next/server";

import {
  getPublishedPostBySlug,
  normalizeSlug,
  updatePostIfRevision,
} from "@/lib/blog/admin";
import { parseBodyEdit } from "@/lib/blog/edit-request";
import {
  authorizedPublisher,
  PUBLISH_PROTOCOL_VERSION,
} from "@/lib/blog/publish-auth";
import { revalidateAfterPostChange } from "@/lib/blog/revalidate-cache";
import type { Post } from "@/lib/db";
import { FEATURE_BLOG } from "@/lib/features";
import { logError } from "@/lib/logger";
import { SITE_URL } from "@/lib/site";

/**
 * Read and correct one published article from outside the admin UI.
 *
 * The writer (Postiz, on behalf of a scheduled editorial job) reads the article,
 * decides what to change, and sends the change back with the revision it read.
 * The PATCH is update-only: it never creates a post, a missing or draft article
 * is a 404, and a revision that moved after the read is a 409 rather than an
 * overwrite. The database enforces that comparison, so an edit that lands
 * between the read and the write cannot be lost.
 *
 * An edit may carry the article's FAQs alongside the new body. Both columns are
 * written by the same conditional statement, so a stale revision changes
 * neither. Omitting `faqs` leaves the stored list alone; sending an empty list
 * clears it.
 *
 * The write and the cache clear are separate outcomes on purpose. Once the row
 * is updated the edit has happened, so a failed purge is reported as a warning
 * rather than an error the caller would retry into a second write.
 */

export const dynamic = "force-dynamic";

const PURGE_WARNING =
  "Updated, but clearing the CDN cache failed. The change may take up to an hour to appear.";

type RouteContext = { params: Promise<{ slug: string }> };

function article(post: Post) {
  return {
    id: post.id,
    slug: post.slug,
    title: post.title,
    body: post.body,
    category: post.category,
    status: post.status,
    revision: post.revision,
    updated_at: post.updatedAt.toISOString(),
    url: `${SITE_URL}/blog/posts/${post.slug}`,
    faqs: post.faqs ?? [],
  };
}

function refuse(request: NextRequest): NextResponse | null {
  if (!FEATURE_BLOG) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!authorizedPublisher(request)) {
    return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  }
  return null;
}

export async function GET(request: NextRequest, context: RouteContext) {
  const denied = refuse(request);
  if (denied) {
    return denied;
  }

  const { slug } = await context.params;
  const post = await getPublishedPostBySlug(slug);
  if (!post) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({
    protocol_version: PUBLISH_PROTOCOL_VERSION,
    article: article(post),
  });
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const denied = refuse(request);
  if (denied) {
    return denied;
  }

  const { slug } = await context.params;
  if (!normalizeSlug(slug)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = parseBodyEdit(payload);
  if (!parsed.ok) {
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status }
    );
  }
  const { expectedRevision, body, faqs } = parsed.value;

  let result;
  try {
    result = await updatePostIfRevision({
      slug,
      expectedRevision,
      body,
      // Absent means the caller is editing the body only and the stored FAQs
      // should survive; an empty list is an explicit clear.
      ...(faqs === undefined ? {} : { faqs }),
    });
  } catch (error) {
    logError("blog-articles-patch", error, { slug });
    return NextResponse.json(
      { error: "Could not update the post" },
      { status: 500 }
    );
  }

  if (result.outcome === "missing") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (result.outcome === "conflict") {
    return NextResponse.json(
      {
        error: "revision_conflict",
        current: {
          revision: result.post.revision,
          updated_at: result.post.updatedAt.toISOString(),
        },
      },
      { status: 409 }
    );
  }

  let warning: string | undefined;
  try {
    const purge = await revalidateAfterPostChange(result.post);
    if (!purge.purgeOk) {
      warning = PURGE_WARNING;
    }
  } catch (error) {
    logError("blog-articles-patch-revalidate", error, { slug });
    warning = PURGE_WARNING;
  }

  return NextResponse.json({
    protocol_version: PUBLISH_PROTOCOL_VERSION,
    article: article(result.post),
    ...(warning ? { warning } : {}),
  });
}
