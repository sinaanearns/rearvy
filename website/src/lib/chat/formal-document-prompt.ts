export const FORMAL_DOCUMENT_INSTRUCTIONS =
  "Write the complete document. Start with a single Markdown # title. " +
  "On the cover, optionally add a > subtitle and **Label:** value lines for supplied details. " +
  "Use ## for each main section. For grouped assignments use ## for each set immediately followed by ### for each question. " +
  "Write any supplied marks after the question title as ' | 10 marks'. Use #### for short subheadings, followed by prose. " +
  "Preserve the requested language, questions and order. Include references only when provided or verified. " +
  "Omit unknown personal details and grading information. The PDF renderer builds the contents list and page numbers. " +
  "Return only the document.";

export function pdfPrompt(text: string) {
  const request = /^(?:\/pdf\b|(?:please )?(?:make|generate|create|prepare|write)(?: me)? (?:a )?pdf\b)\s*([\s\S]*)$/i.exec(text.trim());
  if (request) return FORMAL_DOCUMENT_INSTRUCTIONS + " Request: " + (request[1] || "Format the previous answer as a document.");
}
