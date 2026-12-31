package com.rearvy.android.data.model

private val noPdf = Regex("""\b(?:no|not|never|don't|dont|avoid|skip|without|stop)\b[^.!?]{0,60}\bpdfs?\b|\b(?:plain text|text only|just text|chat only|pdf not required)\b""")
private val exportPdf = Regex("""^/pdf\b|^pdf(?: please)?[.!?]*$|\b(?:as|into|in|to) (?:a )?(?:downloadable )?pdf\b|\b(?:make|create|generate|prepare|write|give|send|provide|want|need|export|download|save|attach) (?:me )?(?:(?:this|that|it) )?(?:a |the )?(?:downloadable )?pdf\b""")
private val document = Regex("""^(?:(?:please|can you|could you|i want you to) )*(?:(?:write|draft|prepare|make|create|generate|complete|compose|give|i need|i want) (?:me )?)?(?:(?:an?|the|my|full|complete|short|detailed|formal|school|college|academic|final|business|\d+[- ]words?) ){0,6}(?:essay|assignment|research paper|term paper|project (?:report|proposal|plan|on|about)|business plan|report|proposal|workbook|thesis|case study)\b""")
private val discussion = Regex("""\b(?:ideas?|topics?|tips|outline|feedback|examples?|template|code|website|docx?|word document|slides|markdown|html|csv|script|video)\b""")
private val pdfHelp = Regex("""^(?:how|what|why|explain|show me how|teach me)\b|\bpdf (?:reader|viewer|generator|parser|editor|library|button|feature|preview|converter)\b""")
private val spaces = Regex("""\s+""")
private val persona = Regex("""^@[^:\n]+:\s*""")
private fun String.request() = trim().lowercase().replace('’', '\'').replaceFirst(persona, "").replace(spaces, " ")

internal fun showPdfFor(request: String, reply: String): Boolean {
    val prompt = request.request()
    if (prompt.isBlank() || reply.isBlank() || noPdf.containsMatchIn(prompt) || pdfHelp.containsMatchIn(prompt)) return false
    if (exportPdf.containsMatchIn(prompt)) return true
    return reply.length >= 450 && ('\n' in reply) && document.containsMatchIn(prompt) && !discussion.containsMatchIn(prompt)
}

private val motion = Regex("""^(?:(?:hey rearvy|hey maria|please|can you|could you|i want you to|i need you to)[, ]+)*(?:make|generate|create|animate|design|produce|render|build|i want|i need)\b.{0,140}\b(?:videos?|reels?|promo|motion graphics?|animation|commercial)\b""")
private val motionDiscussion = Regex("""\b(?:scripts?|storyboards?|ideas?|prompts?|captions?|subtitles?|transcribe|summarize|explain|code|don't|do not|dont|tutorial|outline)\b|\bvideo (?:call|game|chat|conference|player|editor|description|thumbnail|title|app|website)\b""")

internal fun requestsMotion(text: String): Boolean {
    val prompt = text.request()
    return prompt.startsWith("/motion ") || (motion.containsMatchIn(prompt) && !motionDiscussion.containsMatchIn(prompt))
}
