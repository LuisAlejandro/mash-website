/**
 * Validation for the external body-edit request.
 *
 * Kept out of the route so the rules are checked without a server, a database,
 * or a framework: an edit is only accepted with the exact revision the caller
 * read, and with a body that is present and not larger than a post should be.
 */

/** Cards and feeds read the body in one query; a longer one is a mistake. */
export const MAX_EDIT_BODY_LENGTH = 200_000;

export type BodyEditRequest = {
  expectedRevision: number;
  body: string;
};

export type BodyEditParse =
  | { ok: true; value: BodyEditRequest }
  | { ok: false; status: 400 | 413 | 422; error: string };

export function parseBodyEdit(payload: unknown): BodyEditParse {
  if (!payload || typeof payload !== "object") {
    return { ok: false, status: 400, error: "Invalid JSON body" };
  }

  const { expected_revision: expectedRevision, body } = payload as {
    expected_revision?: unknown;
    body?: unknown;
  };

  if (
    typeof expectedRevision !== "number" ||
    !Number.isInteger(expectedRevision) ||
    expectedRevision < 0
  ) {
    return {
      ok: false,
      status: 422,
      error: "expected_revision must be the integer revision that was read",
    };
  }

  if (typeof body !== "string" || !body.trim()) {
    return { ok: false, status: 422, error: "body is required" };
  }

  if (body.length > MAX_EDIT_BODY_LENGTH) {
    return {
      ok: false,
      status: 413,
      error: `body is longer than ${MAX_EDIT_BODY_LENGTH} characters`,
    };
  }

  return { ok: true, value: { expectedRevision, body } };
}
