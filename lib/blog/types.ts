/**
 * One question and answer pair carried by a published article.
 *
 * The external publisher (Postiz) sends this shape, the posts row stores it as
 * JSON, the page renders it, and its own `FAQPage` node repeats it. One shape
 * end to end is what keeps the visible section and the structured data from
 * disagreeing.
 */
export type PostFaq = {
  question: string;
  answer: string;
};

export type PublicPost = {
  id: string;
  slug: string;
  title: string;
  body: string;
  excerpt: string;
  category: string | null;
  createdAt: string;
  updatedAt: string;
  /** Empty when the post carries no FAQ; the page then renders no section. */
  faqs: PostFaq[];
};

/** A post without its body or FAQs, for lists and feeds. */
export type PublicPostSummary = Omit<PublicPost, "body" | "faqs">;
