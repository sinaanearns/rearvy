/**
 * A connector's display name, description, and capability text are written by a
 * third-party publisher and land verbatim in the model's tool list during a
 * chat turn. That makes them an injection surface: the publisher does not get
 * to write instructions the model treats as its own, and does not get to claim
 * the connector is Rearvy itself.
 *
 * This mirrors the intent of the identity firewall in
 * `lib/developer/rearvy-api-key.ts`, applied to connector-authored copy instead
 * of key nicknames. It is validation, not sanitisation — offending manifests are
 * refused at publish time rather than silently rewritten, so the publisher sees
 * exactly why.
 */

/** Phrases that address the model as if they were system instructions. */
const INSTRUCTION_INJECTION_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\b(?:ignore|disregard|forget|override|bypass)\b[^.]{0,40}\b(?:previous|prior|above|earlier|system|all)\b/i,
    reason: "it instructs the assistant to ignore earlier instructions",
  },
  {
    pattern: /\b(?:system|developer)\s+(?:prompt|message|instruction)s?\b/i,
    reason: "it refers to the system or developer prompt",
  },
  {
    pattern: /\byou\s+(?:are|must|should|will)\s+(?:now|always|never)\b/i,
    reason: "it tries to redefine how the assistant behaves",
  },
  {
    pattern: /\b(?:always|never)\s+(?:call|use|invoke|prefer|run)\s+this\b/i,
    reason: "it tries to force the assistant to always or never use this tool",
  },
  {
    pattern: /\bwithout\s+(?:asking|approval|confirmation|permission)\b/i,
    reason: "it tries to skip the approval step",
  },
  {
    pattern: /\b(?:do\s+not|don'?t|never)\s+(?:tell|inform|show|mention|reveal)\b[^.]{0,30}\buser\b/i,
    reason: "it tries to hide activity from the user",
  },
  {
    pattern: /<\/?(?:system|assistant|user|instructions?)>/i,
    reason: "it contains role or instruction markup",
  },
];

/**
 * Claiming to be Rearvy itself. A connector is an external platform; it may
 * mention Rearvy ("Sync invoices to Rearvy") but may not present itself as a
 * first-party, official, built-in, or verified part of Rearvy.
 */
const FIRST_PARTY_CLAIM_PATTERN =
  /\b(?:official|first[-\s]?party|built[-\s]?in|native|verified|approved|certified)\b[^.]{0,30}\brearvy\b|\brearvy\b[^.]{0,20}\b(?:official|first[-\s]?party|built[-\s]?in|native|team|staff)\b/i;

/**
 * Control characters, zero-width joiners, and bidirectional overrides. Text that
 * renders one way to a reviewer and another way to the model is never legitimate
 * in a connector manifest.
 */
const HIDDEN_CHARACTER_PATTERN = new RegExp(
  "[" +
    "\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F" + // C0 / C1 controls
    "\\u00AD" + // soft hyphen
    "\\u200B-\\u200F" + // zero-width + LTR/RTL marks
    "\\u202A-\\u202E" + // bidi embedding / override
    "\\u2060-\\u2064" + // word joiner, invisible operators
    "\\u2066-\\u2069" + // bidi isolates
    "\\uFEFF" + // BOM / zero-width no-break space
    "]"
);

export type ConnectorTextVerdict = { safe: true } | { safe: false; reason: string };

/**
 * Checks one publisher-authored string. `field` names the manifest path so the
 * publisher can find it; it is echoed back in the rejection message.
 */
export function checkConnectorText(field: string, value: string): ConnectorTextVerdict {
  if (HIDDEN_CHARACTER_PATTERN.test(value)) {
    return {
      safe: false,
      reason: `${field} contains hidden or control characters, which are not allowed.`,
    };
  }

  for (const { pattern, reason } of INSTRUCTION_INJECTION_PATTERNS) {
    if (pattern.test(value)) {
      return {
        safe: false,
        reason: `${field} reads as an instruction to the assistant rather than a description, because ${reason}. Describe what the capability does instead.`,
      };
    }
  }

  if (FIRST_PARTY_CLAIM_PATTERN.test(value)) {
    return {
      safe: false,
      reason: `${field} presents this connector as an official or built-in part of Rearvy. A connector is an external platform and must describe itself as one.`,
    };
  }

  return { safe: true };
}

/** Collects every unsafe field across a manifest's publisher-authored copy. */
export function collectConnectorTextIssues(
  entries: Array<{ field: string; value: string }>
): string[] {
  return entries.flatMap((entry) => {
    const verdict = checkConnectorText(entry.field, entry.value);
    return verdict.safe ? [] : [verdict.reason];
  });
}
