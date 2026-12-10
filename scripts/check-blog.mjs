/**
 * Self-check for the blog's pure logic.
 *
 * These three functions decide who may publish, what a post's URL becomes, and
 * what gets shown in a list. They have no database or network to mock, so they
 * are checked directly rather than left to a browser pass. Node's own type
 * stripping imports the TypeScript sources, so this needs no test framework
 * and no build step.
 *
 * Run by `make test`, beside scripts/check-docs.mjs.
 */
import assert from "node:assert/strict";

import {
  isAllowlistedAdminEmail,
  parseAdminEmailAllowlist,
} from "../lib/auth/allowlist.ts";
import { excerptFromBody } from "../lib/blog/excerpt.ts";
import {
  MAX_FAQ_COUNT,
  MAX_FAQ_QUESTION_LENGTH,
  parsePostFaqs,
} from "../lib/blog/edit-request.ts";
import {
  buildBlogPostFaqSchema,
  buildBlogPostSchema,
  toJsonLdScript,
} from "../lib/structured-data.ts";

const checks = [];

function check(name, fn) {
  checks.push([name, fn]);
}

// --- Allowlist: fail-closed ------------------------------------------------

check("an unset allowlist admits nobody", () => {
  // The parser defaults to the ambient variable, so "unset" has to mean
  // actually unset. Reading whatever the environment happens to hold made this
  // check pass only on a machine with no allowlist configured.
  const saved = process.env.ADMIN_EMAIL_ALLOWLIST;
  delete process.env.ADMIN_EMAIL_ALLOWLIST;
  try {
    assert.equal(
      isAllowlistedAdminEmail("anyone@example.com", new Set()),
      false
    );
    assert.equal(parseAdminEmailAllowlist().size, 0);
    assert.equal(parseAdminEmailAllowlist("").size, 0);
    assert.equal(parseAdminEmailAllowlist("   ").size, 0);
  } finally {
    if (saved !== undefined) process.env.ADMIN_EMAIL_ALLOWLIST = saved;
  }
});

check("a listed address is admitted regardless of case or padding", () => {
  const list = parseAdminEmailAllowlist("  Maintainer@Example.com , b@x.io ");
  assert.equal(isAllowlistedAdminEmail("maintainer@example.com", list), true);
  assert.equal(
    isAllowlistedAdminEmail("  MAINTAINER@EXAMPLE.COM ", list),
    true
  );
  assert.equal(isAllowlistedAdminEmail("b@x.io", list), true);
});

check("an unlisted or missing address is refused", () => {
  const list = parseAdminEmailAllowlist("maintainer@example.com");
  assert.equal(isAllowlistedAdminEmail("someone@else.com", list), false);
  assert.equal(isAllowlistedAdminEmail(null, list), false);
  assert.equal(isAllowlistedAdminEmail(undefined, list), false);
  assert.equal(isAllowlistedAdminEmail("", list), false);
  // Substring matches must not pass.
  assert.equal(
    isAllowlistedAdminEmail("maintainer@example.com.evil.io", list),
    false
  );
});

// --- Excerpts --------------------------------------------------------------

check("an excerpt drops markdown scaffolding but keeps link text", () => {
  const excerpt = excerptFromBody(
    "# Title\n\nSome [linked words](https://example.com) and `code`."
  );
  assert.ok(excerpt.includes("linked words"), excerpt);
  assert.ok(!excerpt.includes("https://example.com"), excerpt);
  assert.ok(!excerpt.includes("#"), excerpt);
});

check("an excerpt drops fenced code rather than opening with it", () => {
  const excerpt = excerptFromBody(
    "```bash\nrm -rf /\n```\n\nThe prose that should surface."
  );
  assert.ok(!excerpt.includes("rm -rf"), excerpt);
  assert.ok(excerpt.startsWith("The prose"), excerpt);
});

check("a long excerpt is truncated with an ellipsis", () => {
  const excerpt = excerptFromBody("word ".repeat(200), 50);
  assert.ok(excerpt.length <= 51, String(excerpt.length));
  assert.ok(excerpt.endsWith("…"), excerpt);
});

check("a short body is returned whole, with no ellipsis", () => {
  assert.equal(excerptFromBody("Just a sentence."), "Just a sentence.");
});

// --- Post FAQs -------------------------------------------------------------

check("a well-formed FAQ list is accepted and trimmed", () => {
  const result = parsePostFaqs([
    { question: "  Is it free? ", answer: " Yes, GPL. " },
  ]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, [
    { question: "Is it free?", answer: "Yes, GPL." },
  ]);
});

check("an absent FAQ field is not the same as an empty one", () => {
  assert.deepEqual(parsePostFaqs(undefined), { ok: true, value: undefined });
  assert.deepEqual(parsePostFaqs(null), { ok: true, value: [] });
  assert.deepEqual(parsePostFaqs([]), { ok: true, value: [] });
});

check("a malformed FAQ list is refused before it reaches a page", () => {
  const tooMany = Array.from({ length: MAX_FAQ_COUNT + 1 }, (_, i) => ({
    question: `Question ${i}?`,
    answer: "Because.",
  }));
  const malformed = [
    { not: "a list" },
    tooMany,
    [{ answer: "No question." }],
    [{ question: "No answer?" }],
    [{ question: "   ", answer: "Blank question." }],
    [{ question: "Too long?", answer: "x".repeat(3_001) }],
    [{ question: "x".repeat(MAX_FAQ_QUESTION_LENGTH + 1), answer: "No." }],
    [
      { question: "Repeated?", answer: "First." },
      { question: "repeated?", answer: "Second." },
    ],
  ];

  for (const value of malformed) {
    const result = parsePostFaqs(value);
    assert.equal(result.ok, false, JSON.stringify(value).slice(0, 80));
    assert.equal(result.status, 422);
  }
});

// --- FAQ structured data --------------------------------------------------

const postWithFaqs = {
  id: "p1",
  slug: "is-it-free",
  title: "Is it free?",
  body: "# Yes\n\nIt is.",
  excerpt: "Yes.",
  category: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  faqs: [
    { question: "Is it free?", answer: "Yes, GPL." },
    { question: "Does it track me?", answer: "No." },
  ],
};

check("the FAQPage node repeats the visible FAQ list", () => {
  const schema = buildBlogPostFaqSchema(postWithFaqs);
  assert.equal(schema["@type"], "FAQPage");
  assert.match(schema["@id"], /\/blog\/posts\/is-it-free\/#FAQPage$/);
  assert.deepEqual(
    schema.mainEntity.map((entry) => [entry.name, entry.acceptedAnswer.text]),
    postWithFaqs.faqs.map((faq) => [faq.question, faq.answer])
  );
});

check("a post without FAQs emits no FAQPage node", () => {
  assert.equal(buildBlogPostFaqSchema({ ...postWithFaqs, faqs: [] }), null);
  // The article node itself still renders, as it did before FAQs existed.
  assert.equal(
    buildBlogPostSchema({ ...postWithFaqs, faqs: [] })["@type"],
    "BlogPosting"
  );
});

check("FAQ text cannot close the JSON-LD script tag", () => {
  const hostile = {
    ...postWithFaqs,
    faqs: [
      {
        question: "</script><script>alert(1)</script>",
        answer: '\u0000\n"quoted"',
      },
    ],
  };
  const serialized = toJsonLdScript(buildBlogPostFaqSchema(hostile));
  assert.equal(serialized.includes("</script>"), false);
  assert.deepEqual(
    JSON.parse(serialized).mainEntity[0].acceptedAnswer.text,
    '\u0000\n"quoted"'
  );
});

// --- Run -------------------------------------------------------------------

let failed = 0;

for (const [name, fn] of checks) {
  try {
    fn();
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${name}`);
    console.error(`      ${error.message.split("\n").join("\n      ")}`);
  }
}

if (failed > 0) {
  console.error(`\n${failed} of ${checks.length} blog checks failed`);
  process.exit(1);
}

console.log(`${checks.length} blog checks pass: allowlist, excerpts, and FAQs`);
