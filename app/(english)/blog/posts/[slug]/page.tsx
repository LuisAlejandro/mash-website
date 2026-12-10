import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";

import FriendlyDate from "@/app/components/friendly-date";
import { JsonLdScript } from "@/app/components/json-ld-script";
import { getPublishedPostBySlug } from "@/lib/blog";
import { FEATURE_BLOG } from "@/lib/features";
import { logError } from "@/lib/logger";
import { markdownToHtml } from "@/lib/markdown-to-html";
import { socialOpenGraph } from "@/lib/metadata";
import { APP_NAME } from "@/lib/site";
import {
  buildBlogPostFaqSchema,
  buildBlogPostSchema,
} from "@/lib/structured-data";

type PageProps = { params: Promise<{ slug: string }> };

/**
 * One hour of ISR. A published post has no per-visitor data, and the publish
 * path already invalidates it by path, so the cache only exists to keep a Neon
 * query and a Markdown render off every request.
 */
export const revalidate = 3600;

/**
 * `generateMetadata` and the page both need the post. React dedupes them within
 * one render, so the database is asked once.
 */
const readPost = cache(getPublishedPostBySlug);

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  if (!FEATURE_BLOG) {
    return { title: `Blog | ${APP_NAME}` };
  }

  const { slug } = await params;
  const post = await readPost(slug).catch(() => null);

  if (!post) {
    return { title: `Blog | ${APP_NAME}` };
  }

  return {
    title: `${post.title} | ${APP_NAME}`,
    description: post.excerpt,
    alternates: {
      canonical: `/blog/posts/${post.slug}`,
      types: {
        "text/markdown": [
          {
            url: `/blog/posts/${post.slug}.md`,
            title: `${post.title} (Markdown)`,
          },
        ],
      },
    },
    openGraph: {
      ...socialOpenGraph("en"),
      type: "article",
      title: post.title,
      description: post.excerpt,
      url: `/blog/posts/${post.slug}`,
      publishedTime: post.createdAt,
      modifiedTime: post.updatedAt,
    },
  };
}

export default async function BlogPostPage({ params }: PageProps) {
  if (!FEATURE_BLOG) {
    notFound();
  }

  const { slug } = await params;

  let post: Awaited<ReturnType<typeof getPublishedPostBySlug>>;
  try {
    post = await readPost(slug);
  } catch (error) {
    logError("blog-post", error, { slug });
    throw error;
  }

  // Null covers both "no such post" and "that post is still a draft".
  if (!post) {
    notFound();
  }

  // The same array feeds the visible section and the FAQPage node, so the
  // structured data cannot claim a question the reader cannot see.
  const faqSchema = buildBlogPostFaqSchema(post);

  return (
    <div className="blog-wrap">
      <JsonLdScript data={buildBlogPostSchema(post)} />
      {faqSchema ? <JsonLdScript data={faqSchema} /> : null}
      <Link href="/blog" className="blog-back">
        ← Blog
      </Link>
      <article>
        <header className="blog-head">
          {post.category ? (
            <Link
              href={`/blog/category/${encodeURIComponent(post.category)}`}
              className="post-category"
              rel="tag"
            >
              {post.category}
            </Link>
          ) : null}
          <h1 className="blog-title">{post.title}</h1>
          <p className="post-meta">
            Published <FriendlyDate dateString={post.createdAt} />
          </p>
        </header>
        <div
          className="post-body"
          // markdownToHtml sanitizes with rehype-sanitize before it returns;
          // the rule only recognises DOMPurify, which cannot load on Netlify.
          // nosemgrep: typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml
          dangerouslySetInnerHTML={{ __html: await markdownToHtml(post.body) }}
        />
        {post.faqs.length > 0 ? (
          <section className="post-faq" aria-labelledby="post-faqs">
            <h2 className="post-faq-title" id="post-faqs">
              Frequently asked questions
            </h2>
            <div className="faq-list">
              {post.faqs.map((item, index) => (
                <details
                  className="faq-item"
                  key={`${index}-${item.question}`}
                  open={index === 0}
                >
                  <summary>
                    <span className="faq-q">{item.question}</span>
                  </summary>
                  <p>{item.answer}</p>
                </details>
              ))}
            </div>
          </section>
        ) : null}
      </article>
    </div>
  );
}
