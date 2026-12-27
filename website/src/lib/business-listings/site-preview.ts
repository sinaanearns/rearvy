/**
 * A listing's name and description, read from the business's own website so
 * the owner only has to paste a URL. Only the page's own metadata is used:
 * Open Graph first, then the standard title and description tags.
 */

export type SitePreview = { name: string | null; description: string | null };

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

function decodeEntities(value: string) {
  return value
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9#]+);/gi, (match, code: string) => {
      const lower = code.toLowerCase();
      if (lower in ENTITIES) return ENTITIES[lower];
      if (lower.startsWith("#x")) {
        const point = parseInt(lower.slice(2), 16);
        return Number.isFinite(point) && point > 0 && point < 0x110000 ? String.fromCodePoint(point) : match;
      }
      if (lower.startsWith("#")) {
        const point = parseInt(lower.slice(1), 10);
        return Number.isFinite(point) && point > 0 && point < 0x110000 ? String.fromCodePoint(point) : match;
      }
      return match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function metaContent(head: string, key: string) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${escaped}["']`, "i"),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(head);
    if (match?.[1]) {
      const value = decodeEntities(match[1]);
      if (value) return value;
    }
  }
  return null;
}

/** Drops " | Tagline" and " - Home" style suffixes from a page title. */
function cleanTitle(title: string) {
  const [first] = title.split(/\s+[|·–—-]\s+/);
  return (first || title).trim();
}

export function extractSitePreview(html: string): SitePreview {
  const head = html.slice(0, 200_000);
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const name =
    metaContent(head, "og:site_name") ??
    (metaContent(head, "og:title") ? cleanTitle(metaContent(head, "og:title") as string) : null) ??
    (titleTag ? cleanTitle(decodeEntities(titleTag)) : null);
  const description =
    metaContent(head, "og:description") ??
    metaContent(head, "description") ??
    metaContent(head, "twitter:description");
  return {
    name: name ? name.slice(0, 80) : null,
    description: description ? description.slice(0, 1200) : null,
  };
}
