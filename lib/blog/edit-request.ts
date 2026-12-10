/**
 * Validation for the external article requests.
 *
 * Kept out of the routes so the rules are checked without a server, a database,
 * or a framework: an edit is only accepted with the exact revision the caller
 * read, with a body that is present and not larger than a post should be, and
 * with FAQs that a page can actually render. The same FAQ rules guard the
 * publish route, so a post can only be stored with a list this module accepts.
 */

import type { PostFaq } from "./types";

/** Cards and feeds read the body in one query; a longer one is a mistake. */
export const MAX_EDIT_BODY_LENGTH = 200_000;

/**
 * The bounds a post's FAQ list has to satisfy.
 *
 * These match the provider-neutral limits the publisher validates against
 * before it sends anything, so the endpoint accepts every list that reached it
 * and refuses only what no site could render: more pairs than a page should
 * carry, an empty question or answer, a duplicate question, or a value so long
 * it is prose rather than an answer.
 */
export const MAX_FAQ_COUNT = 20;
export const MAX_FAQ_QUESTION_LENGTH = 300;
export const MAX_FAQ_ANSWER_LENGTH = 3_000;

export type BodyEditRequest = {
  expectedRevision: number;
  body: string;
  /**
   * Absent means the request did not mention FAQs and the stored ones stay.
   * An empty list means the caller is clearing them.
   */
  faqs?: PostFaq[];
};

export type BodyEditParse =
  | { ok: true; value: BodyEditRequest }
  | { ok: false; status: 400 | 413 | 422; error: string };

export type FaqParse =
  | { ok: true; value: PostFaq[] | undefined }
  | { ok: false; status: 422; error: string };

function isFaqText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= maxLength
  );
}

/**
 * Validate the `faqs` member of a publish or edit payload.
 *
 * `undefined` (and a missing key) passes through as `undefined`, because a
 * publish that mentions no FAQs and an edit that leaves them alone are both
 * valid requests and mean different things to the caller. `null` and `[]` both
 * mean "no FAQs" and normalize to an empty list.
 */
export function parsePostFaqs(value: unknown): FaqParse {
  if (value === undefined) {
    return { ok: true, value: undefined };
  }

  if (value === null) {
    return { ok: true, value: [] };
  }

  if (!Array.isArray(value)) {
    return {
      ok: false,
      status: 422,
      error: "faqs must be a list of question and answer pairs",
    };
  }

  if (value.length > MAX_FAQ_COUNT) {
    return {
      ok: false,
      status: 422,
      error: `faqs may carry at most ${MAX_FAQ_COUNT} pairs`,
    };
  }

  const faqs: PostFaq[] = [];
  const seen = new Set<string>();

  for (const [index, entry] of value.entries()) {
    const item = entry as { question?: unknown; answer?: unknown } | null;

    if (!isFaqText(item?.question, MAX_FAQ_QUESTION_LENGTH)) {
      return {
        ok: false,
        status: 422,
        error: `faqs[${index}].question must be 1-${MAX_FAQ_QUESTION_LENGTH} characters`,
      };
    }

    if (!isFaqText(item?.answer, MAX_FAQ_ANSWER_LENGTH)) {
      return {
        ok: false,
        status: 422,
        error: `faqs[${index}].answer must be 1-${MAX_FAQ_ANSWER_LENGTH} characters`,
      };
    }

    const question = item.question.trim();
    const key = question.toLowerCase();
    if (seen.has(key)) {
      return {
        ok: false,
        status: 422,
        error: `faqs[${index}].question duplicates an earlier question`,
      };
    }
    seen.add(key);

    faqs.push({ question, answer: item.answer.trim() });
  }

  return { ok: true, value: faqs };
}

export function parseBodyEdit(payload: unknown): BodyEditParse {
  if (!payload || typeof payload !== "object") {
    return { ok: false, status: 400, error: "Invalid JSON body" };
  }

  const {
    expected_revision: expectedRevision,
    body,
    faqs: rawFaqs,
  } = payload as {
    expected_revision?: unknown;
    body?: unknown;
    faqs?: unknown;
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

  const parsedFaqs = parsePostFaqs(rawFaqs);
  if (!parsedFaqs.ok) {
    return { ok: false, status: parsedFaqs.status, error: parsedFaqs.error };
  }

  return {
    ok: true,
    value: {
      expectedRevision,
      body,
      ...(parsedFaqs.value === undefined ? {} : { faqs: parsedFaqs.value }),
    },
  };
}
