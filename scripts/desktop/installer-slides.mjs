// Public examples only. Keep capabilities aligned with product-docs.ts.
export const installerSlides = [
  {
    id: "documents", label: "Documents & drafts",
    title: ["From scattered notes", "to a clear next step."],
    body: ["Summarize documents, find the key", "points, and prepare work you can use."],
    detail: ["Start with a file and an outcome.", "Review the result in your workspace."],
    prompt: ["Turn these notes into a brief", "and draft a follow-up email."],
    heading: "Your meeting, made actionable",
    rows: ["A concise meeting summary", "Owners and next steps", "An email draft for your review"],
    footnote: "Example task · Supported files required",
  },
  {
    id: "research", label: "Research & compare",
    title: ["Less searching.", "More understanding."],
    body: ["Explore a topic, compare options,", "and bring the useful details together."],
    detail: ["Ask for sources and clear tradeoffs.", "Check the evidence before deciding."],
    prompt: ["Compare these three suppliers.", "Include sources and open questions."],
    heading: "A comparison you can check",
    rows: ["Options compared side by side", "Links back to the sources", "Unverified details flagged"],
    footnote: "Example task · Web tools required",
  },
  {
    id: "apps", label: "Connected apps",
    title: ["Your tools.", "Working together."],
    body: ["Bring supported apps into Rearvy", "and give your work more context."],
    detail: ["Connect the services you need.", "Review actions that need approval."],
    prompt: ["Summarize my connected inbox", "and draft the replies I should review."],
    heading: "Move from context to a draft",
    rows: ["Important messages summarized", "Reply drafts prepared", "You review before anything sends"],
    footnote: "Example task · Connection & access required",
  },
  {
    id: "voice", label: "Voice input",
    title: ["Speak your thoughts.", "Keep your flow."],
    body: ["Turn a spoken idea into editable", "text in your conversation."],
    detail: ["Correct the names and details.", "Send your message when it is ready."],
    prompt: ["Here are my notes from the call.", "Help me turn them into action items."],
    heading: "Your voice, ready to work with",
    rows: ["Speak into the chat composer", "Review and edit the transcript", "Send when you are ready"],
    footnote: "Example task · Microphone access required",
  },
];

const escapeXml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

export function renderInstallerSlide(slide, index) {
  const lines = (items, x, y, step, attrs = "") => items.map((item, row) =>
    `<text x="${x}" y="${y + row * step}" ${attrs}>${escapeXml(item)}</text>`).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="720" viewBox="0 0 900 360">
  <defs>
    <linearGradient id="backdrop" x2="1" y2="1"><stop stop-color="#a5b4f0"/><stop offset=".48" stop-color="#7976c7"/><stop offset="1" stop-color="#28273f"/></linearGradient>
    <linearGradient id="panel" x2="1" y2="1"><stop stop-color="#34384d"/><stop offset="1" stop-color="#202330"/></linearGradient>
  </defs>
  <rect width="900" height="360" fill="#0b0c10"/>
  <g font-family="Segoe UI, Arial, sans-serif">
    <text x="20" y="35" fill="#b6b7f2" font-size="20">${escapeXml(slide.label)}</text>
    <g fill="#fff" font-size="34" font-weight="600">${lines(slide.title, 20, 88, 43)}</g>
    <g fill="#c6c8d2" font-size="22">${lines(slide.body, 20, 178, 30)}${lines(slide.detail, 20, 250, 30)}</g>
    ${installerSlides.map((_, dot) => `<rect x="${20 + dot * 29}" y="325" width="${dot === index ? 22 : 7}" height="7" rx="3.5" fill="${dot === index ? "#b6b7f2" : "#4a4c59"}"/>`).join("")}
    <text x="140" y="333" fill="#a9adbd" font-size="17">${index + 1} of ${installerSlides.length}</text>
    <rect x="452" y="12" width="438" height="336" rx="14" fill="url(#backdrop)"/>
    <rect x="475" y="35" width="392" height="291" rx="20" fill="url(#panel)"/>
    <text x="495" y="66" fill="#bec5db" font-size="17">Try asking Rearvy</text>
    <rect x="495" y="81" width="352" height="72" rx="12" fill="#454b62"/>
    <g fill="#fff" font-size="20">${lines(slide.prompt, 509, 111, 27)}</g>
    <text x="495" y="189" fill="#fff" font-size="20" font-weight="600">${escapeXml(slide.heading)}</text>
    <g fill="#d8dbea" font-size="19">${lines(slide.rows, 511, 221, 29)}</g>
    ${slide.rows.map((_, row) => `<circle cx="498" cy="${215 + row * 29}" r="3" fill="#b6b7f2"/>`).join("")}
    <text x="495" y="309" fill="#b6bacb" font-size="15">${escapeXml(slide.footnote)}</text>
  </g>
</svg>`;
}
