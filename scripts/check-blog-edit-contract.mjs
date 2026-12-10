/**
 * Self-check for the external article edit contract.
 *
 * The interesting part of an edit request is what it refuses: a missing or
 * non-integer revision, an empty body, one larger than a post may be, or FAQs
 * a page could not render. Those rules live in lib/blog/edit-request.ts with no
 * server or database around them, so they are checked directly here. The
 * database side of the contract — that a revision comparison and the write of
 * body and FAQs are the same statement — is proven against a disposable
 * Postgres by scripts/check-post-revision.sh.
 *
 * Run by `make test`, beside scripts/check-blog.mjs.
 */
import assert from "node:assert/strict";

import {
  MAX_EDIT_BODY_LENGTH,
  MAX_FAQ_COUNT,
  parseBodyEdit,
} from "../lib/blog/edit-request.ts";

const checks = [];

function check(name, fn) {
  checks.push([name, fn]);
}

check("an edit needs the revision that was read", () => {
  for (const payload of [
    {},
    { body: "new body" },
    { expected_revision: "1", body: "new body" },
    { expected_revision: 1.5, body: "new body" },
    { expected_revision: -1, body: "new body" },
    { expected_revision: null, body: "new body" },
  ]) {
    const result = parseBodyEdit(payload);
    assert.equal(result.ok, false, JSON.stringify(payload));
    assert.equal(result.status, 422);
  }
});

check("revision zero is a real revision", () => {
  const result = parseBodyEdit({ expected_revision: 0, body: "new body" });
  assert.deepEqual(result, {
    ok: true,
    value: { expectedRevision: 0, body: "new body" },
  });
});

check("an empty or non-string body is refused", () => {
  for (const body of ["", "   ", 42, null, undefined, ["a"]]) {
    const result = parseBodyEdit({ expected_revision: 3, body });
    assert.equal(result.ok, false, JSON.stringify(body));
    assert.equal(result.status, 422);
  }
});

check("a body larger than a post may be is refused", () => {
  const result = parseBodyEdit({
    expected_revision: 3,
    body: "x".repeat(MAX_EDIT_BODY_LENGTH + 1),
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, 413);
});

check("a non-object payload is a bad request", () => {
  for (const payload of [null, "text", 7, []]) {
    const result = parseBodyEdit(payload);
    assert.equal(result.ok, false);
  }
});

check("a valid edit is passed through unchanged", () => {
  const body = "## Heading\n\nA corrected paragraph.";
  const result = parseBodyEdit({ expected_revision: 12, body });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { expectedRevision: 12, body });
});

check("an edit carries body and FAQs in one request", () => {
  const result = parseBodyEdit({
    expected_revision: 4,
    body: "A corrected paragraph.",
    faqs: [
      { question: " Why? ", answer: " Because. " },
      { question: "How?", answer: "Like this." },
    ],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    expectedRevision: 4,
    body: "A corrected paragraph.",
    faqs: [
      { question: "Why?", answer: "Because." },
      { question: "How?", answer: "Like this." },
    ],
  });
});

check("an edit that omits FAQs leaves them alone", () => {
  const result = parseBodyEdit({ expected_revision: 4, body: "Body." });
  assert.equal(result.ok, true);
  assert.equal("faqs" in result.value, false);
});

check("an empty FAQ list is an explicit clear", () => {
  const result = parseBodyEdit({
    expected_revision: 4,
    body: "Body.",
    faqs: [],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.faqs, []);
});

check("a malformed FAQ edit is refused", () => {
  const malformed = [
    "not a list",
    [{ question: "No answer?" }],
    [{ question: "", answer: "Blank question." }],
    Array.from({ length: MAX_FAQ_COUNT + 1 }, (_, i) => ({
      question: `Question ${i}?`,
      answer: "Because.",
    })),
  ];

  for (const faqs of malformed) {
    const result = parseBodyEdit({
      expected_revision: 4,
      body: "Body.",
      faqs,
    });
    assert.equal(result.ok, false, JSON.stringify(faqs).slice(0, 80));
    assert.equal(result.status, 422);
  }
});

let failed = 0;
for (const [name, fn] of checks) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`not ok - ${name}`);
    console.error(error);
  }
}

if (failed > 0) {
  process.exit(1);
}
