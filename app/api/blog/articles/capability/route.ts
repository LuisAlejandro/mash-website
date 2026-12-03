import { NextRequest, NextResponse } from "next/server";

import { FEATURE_BLOG } from "@/lib/features";
import {
  authorizedPublisher,
  PUBLISH_PROTOCOL_VERSION,
} from "@/lib/blog/publish-auth";

/**
 * What this endpoint can do for an external publisher.
 *
 * A publisher that only knows the original publish route has no way to tell
 * whether an update would be safe, so it asks here first. The answer is the
 * protocol version and whether the update path refuses a stale revision.
 */

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  if (!FEATURE_BLOG) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!authorizedPublisher(request)) {
    return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  }

  return NextResponse.json({
    protocol_version: PUBLISH_PROTOCOL_VERSION,
    read: true,
    update: true,
    conditional_write: true,
    revision: "database",
  });
}
