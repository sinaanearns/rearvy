import Link from "next/link";
import type { ReactNode } from "react";

import { BLOG_POSTS, BLOG_TOPICS, blogPostHref } from "@/lib/rearvy-labs/blog";
import { RESOURCE_GROUPS } from "./resources";

const navLinkClass = "block rounded-lg px-3 py-2 text-white/75 transition hover:bg-white/10 hover:text-white aria-[current=page]:bg-white/10 aria-[current=page]:text-white";

export function BlogFrame({ children, currentPost }: { children: ReactNode; currentPost?: string }) {
  const index = currentPost ? "/blog" : "";

  return (
    <div className="grid items-start gap-10 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12">
      <nav aria-label="Blog navigation" className="text-sm lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto lg:overscroll-contain">
        <ul className="flex flex-wrap gap-1 lg:block">
          <li><Link href="/blog" className={navLinkClass} aria-current={currentPost ? undefined : "page"}>Blog home</Link></li>
          <li><Link href={`${index}#all-posts`} className={navLinkClass}>All posts</Link></li>
          <li><Link href={`${index}#resources`} className={navLinkClass}>Resources</Link></li>
        </ul>
        <div className="hidden lg:block">
          <p className="mt-6 px-3 pb-1 font-semibold">Topics</p>
          <ul>
            {Object.entries(BLOG_TOPICS).map(([key, label]) => (
              <li key={key}><Link href={`${index}#topic-${key}`} className={navLinkClass}>{label}</Link></li>
            ))}
          </ul>
          <p className="mt-6 px-3 pb-1 font-semibold">Recent posts</p>
          <ul>
            {BLOG_POSTS.slice(0, 4).map(({ slug, title }) => (
              <li key={slug}>
                <Link href={blogPostHref(slug)} aria-current={slug === currentPost ? "page" : undefined} className={navLinkClass}>{title}</Link>
              </li>
            ))}
          </ul>
          <p className="mt-6 px-3 pb-1 font-semibold">Explore Rearvy</p>
          <ul>
            {RESOURCE_GROUPS.map(({ id, label }) => (
              <li key={id}><Link href={`${index}#${id}`} className={navLinkClass}>{label}</Link></li>
            ))}
          </ul>
        </div>
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
