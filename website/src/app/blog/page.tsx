import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { SkyPublicPage } from "@/components/public/sky/sky-public-page";
import { BLOG_POSTS, BLOG_TOPICS, blogPostHref } from "@/lib/rearvy-labs/blog";
import { BlogFrame } from "./blog-frame";
import { RESOURCE_GROUPS } from "./resources";

const title = "Rearvy Blog | Stories, Guides & Resources";
const description = "Explore Rearvy Labs news, practical guides for working with AI, and links to Rearvy products, developer resources, and support.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/blog" },
  openGraph: { title, description, url: "/blog", type: "website", images: ["/rearvy-social.png"] },
  twitter: { card: "summary_large_image", title, description, images: ["/rearvy-social.png"] },
};

const [featuredPost, ...morePosts] = BLOG_POSTS;

export default function BlogPage() {
  return (
    <SkyPublicPage
      title="Rearvy Blog"
      description="News from Rearvy Labs, practical guides for working with AI, and resources for getting started."
      primaryCta={{ href: "#all-posts", label: "Browse posts", icon: ArrowRight }}
      secondaryCta={{ href: "#resources", label: "Explore resources" }}
    >
      <BlogFrame>
        <section id="all-posts" aria-labelledby="posts-heading" className="scroll-mt-6">
          <h2 id="posts-heading" className="sr-only">All posts</h2>
          <article id={`topic-${featuredPost.topic}`} className="scroll-mt-6">
            <Link href={blogPostHref(featuredPost.slug)} className="group block overflow-hidden rounded-[14px] bg-[#1c1c1f]">
              {featuredPost.coverLogos && (
                <div aria-hidden="true" className="rearvy-sky flex aspect-[2.6] items-center justify-center gap-4 sm:gap-10">
                  {featuredPost.coverLogos.map((src) => (
                    <div key={src} className="grid aspect-square w-[17%] max-w-[94px] place-items-center rounded-[22%] bg-white p-[3%] shadow-lg">
                      <Image src={src} alt="" width={52} height={52} className="h-auto w-full" />
                    </div>
                  ))}
                </div>
              )}
              <div className="p-7 sm:p-8">
                <p className="text-sm font-medium text-white/75">{BLOG_TOPICS[featuredPost.topic]}</p>
                <h3 className="mt-2 text-2xl font-semibold leading-tight tracking-tight group-hover:underline">{featuredPost.title}</h3>
                <p className="mt-3 text-[16px] leading-7 text-white/75">{featuredPost.summary}</p>
              </div>
            </Link>
          </article>

          {Object.entries(BLOG_TOPICS).map(([key, label]) => {
            const posts = morePosts.filter((post) => post.topic === key);
            if (posts.length === 0) return null;

            return (
              <section key={key} id={key === featuredPost.topic ? undefined : `topic-${key}`} aria-labelledby={`heading-${key}`} className="mt-12 scroll-mt-6">
                <h3 id={`heading-${key}`} className="mb-4 text-2xl font-semibold tracking-tight">{label}</h3>
                <ul className="divide-y divide-white/10">
                  {posts.map((post) => (
                    <li key={post.slug}>
                      <article>
                        <Link href={blogPostHref(post.slug)} className="group flex items-start justify-between gap-4 rounded-lg px-3 py-5 hover:bg-white/[0.06]">
                          <div>
                            <h4 className="text-lg font-semibold leading-snug tracking-tight group-hover:underline">{post.title}</h4>
                            <p className="mt-2 text-[16px] leading-7 text-white/75">{post.summary}</p>
                          </div>
                          <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-white/75" aria-hidden />
                        </Link>
                      </article>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </section>

        <section id="resources" aria-labelledby="resources-heading" className="mt-16 scroll-mt-6 border-t border-white/10 pt-10">
          <h2 id="resources-heading" className="mb-6 text-2xl font-semibold tracking-tight">Rearvy resources</h2>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {RESOURCE_GROUPS.map(({ id, label, links }) => (
              <section key={id} id={id} aria-labelledby={`heading-${id}`} className="scroll-mt-6 rounded-[14px] bg-[#1c1c1f] p-6">
                <h3 id={`heading-${id}`} className="text-lg font-semibold tracking-tight">{label}</h3>
                <ul className="mt-3">
                  {links.map((link) => (
                    <li key={link.href}>
                      <Link href={link.href} prefetch={false} className="inline-block rounded-md py-2 text-sm text-white/75 hover:text-white hover:underline">{link.label}</Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>
      </BlogFrame>
    </SkyPublicPage>
  );
}
