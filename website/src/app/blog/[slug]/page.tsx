import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight } from "lucide-react";

import { SkyPublicPage } from "@/components/public/sky/sky-public-page";
import { BLOG_POSTS, BLOG_TOPICS, blogPostHref } from "@/lib/rearvy-labs/blog";
import { BlogFrame } from "../blog-frame";
import { RESOURCE_GROUPS } from "../resources";

type BlogPostPageProps = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return BLOG_POSTS.map(({ slug }) => ({ slug }));
}

async function getPost(params: Promise<{ slug: string }>) {
  const { slug } = await params;
  const post = BLOG_POSTS.find((post) => post.slug === slug);
  if (!post) notFound();
  return post;
}

export async function generateMetadata({ params }: BlogPostPageProps): Promise<Metadata> {
  const post = await getPost(params);
  const title = `${post.title} | Rearvy Blog`;
  const description = post.summary;
  const url = blogPostHref(post.slug);
  const images = ["/rearvy-social.png"];

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: "article", images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default async function BlogPostPage({ params }: BlogPostPageProps) {
  const post = await getPost(params);
  const related = RESOURCE_GROUPS.flatMap((group) => [...group.links]).find(({ href }) => href === post.relatedHref);

  return (
    <SkyPublicPage
      eyebrow={BLOG_TOPICS[post.topic]}
      title={post.title}
      description={post.summary}
      primaryCta={{ href: "/blog#all-posts", label: "Browse all posts" }}
    >
      <BlogFrame currentPost={post.slug}>
        <article aria-labelledby="page-heading" className="max-w-2xl">
          <div className="space-y-5 text-[16px] leading-7 text-white/85">
            {post.body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </div>
          {related && (
            <Link href={related.href} className="mt-8 inline-flex items-center gap-2 rounded-sm font-semibold hover:underline">
              {related.label}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          )}
        </article>
      </BlogFrame>
    </SkyPublicPage>
  );
}
