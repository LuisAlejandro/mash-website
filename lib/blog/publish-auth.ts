import { timingSafeEqual } from "node:crypto";

import type { NextRequest } from "next/server";

/**
 * The version of the external post contract this deployment implements.
 *
 * Version 1 is the original publish-only endpoint. Version 2 adds a read of one
 * published article and an update-only PATCH guarded by a database revision, so
 * an external publisher can correct an article without risking a newer edit.
 */
export const PUBLISH_PROTOCOL_VERSION = 2;

/**
 * Bearer token for the external publication and edit routes.
 *
 * The admin server actions prove who is calling by reading the session cookie,
 * which an external publisher (Postiz) cannot produce, so these routes
 * authenticate with a token instead. It is a write path, so the token lives in
 * its own variable: sharing REVALIDATE_SECRET would let anyone allowed to clear
 * the cache also write posts.
 */
export function authorizedPublisher(request: NextRequest): boolean {
  const expected = process.env.BLOG_PUBLISH_TOKEN;
  if (!expected) {
    return false;
  }

  const header = request.headers.get("authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  const given = match?.[1]?.trim();
  if (!given) {
    return false;
  }

  const givenBuffer = Buffer.from(given);
  const expectedBuffer = Buffer.from(expected);
  return (
    givenBuffer.length === expectedBuffer.length &&
    timingSafeEqual(givenBuffer, expectedBuffer)
  );
}
