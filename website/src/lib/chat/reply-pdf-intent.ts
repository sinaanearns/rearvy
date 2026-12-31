import { pdfPrompt } from "./formal-document-prompt";

const declinePdf = /\b(?:no|without|skip|avoid|not|never|don't|do not|stop)\b[^.!?\n]{0,55}\bpdfs?\b|\bpdfs?\s+(?:is\s+)?(?:not needed|not required|off)\b|\b(?:plain text|text only|chat only|just text)\b/i;
const otherFormat = /\b(?:docx?|word document|pptx?|slides|markdown|html|txt|xlsx|csv)\b/i;
const pdfOutput = /\b(?:as|into|in|to)\s+(?:a\s+)?(?:downloadable\s+)?pdf\b|\b(?:give|send|provide|want|need|export|download|generate|create|make|prepare|save|attach)\s+(?:me\s+)?(?:(?:this|that|it|the answer)\s+)?(?:a\s+|the\s+)?(?:downloadable\s+)?pdf\b|^pdf(?: please)?[.!?]*$/i;
const writingRequest = /^(?:(?:can|could|will|would) you |please |help me |i (?:need|want|would like) (?:you to )?|(?:write|draft|create|make|prepare|generate|produce|compose|complete|give|do) (?:me )?)+/i;
const documentType = /^(?:(?:an?|the|my|full|complete|detailed|formal|short|long|school|college|research|final|academic|business|\d+[- ]words?) ){0,6}(?:essay|assignment|term paper|research paper|project(?: report| proposal| plan| on| about)|report|proposal|business plan|workbook|thesis|case study)\b/i;

/** Conservative local filter. A long answer or Markdown headings alone are never enough. */
export function shouldPreviewReplyPdf(requestText: string, text: string): boolean {
  const request = requestText.trim().replace(/^@[^:\n]+:\s*/, "").replace(/’/g, "'").replace(/\s+/g, " ");
  if (!request || !text.trim() || declinePdf.test(request)) return false;
  if (/^\/pdf\b/i.test(request)) return true;
  if (/^(?:how (?:do|can|to)|what (?:is|are)|why|explain how|show me how)\b/i.test(request)) return false;
  if (/\bpdf (?:reader|viewer|generator|parser|editor|library|button|feature|preview|converter)\b/i.test(request)) return false;
  if (pdfPrompt(request) || pdfOutput.test(request)) return true;

  if (!writingRequest.test(request) && !/^(?:essay|project|report|assignment) (?:on|about)\b/i.test(request)) return false;
  if (otherFormat.test(request) || !documentType.test(request.replace(writingRequest, ""))) return false;
  if (/\b(?:ideas?|topics?|tips|outline|feedback|examples?|suggestions?|template|code|app|website|repository)\b/i.test(request)) return false;
  // Avoid turning acknowledgements, clarifying questions and code into documents.
  const prose = text.replace(/```[\s\S]*?```/g, "").trim();
  return prose.length >= 450 && /\n\s*\n|^##\s+/m.test(prose);
}
