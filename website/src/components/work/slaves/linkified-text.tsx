import { Fragment } from "react";

import { splitLinks } from "@/lib/text-links";

/**
 * Plain text where web links are underlined and open in the browser. The link
 * is a real anchor with `noopener`, so the desktop app hands it to the system
 * browser and the page it opens gets no reference back to this one.
 */
export function LinkifiedText({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((part, index) =>
        part.type === "link" ? (
          <a
            key={index}
            href={part.value}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-primary underline underline-offset-2 hover:opacity-80 focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {part.value}
          </a>
        ) : (
          <Fragment key={index}>{part.value}</Fragment>
        )
      )}
    </>
  );
}
