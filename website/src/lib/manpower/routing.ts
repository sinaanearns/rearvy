const request =
  /^\/(?:manpower|staffing)\b|\b(?:manpower|staffing|candidates?|vacanc(?:y|ies)|demand letters?|cvs?|job orders?|shift shortages?|shifts|timesheets?|deployment tracker|shift coverage|staff roster|interview shortlist|recruitment|worker placements?|(?:mark|set)\b.{1,100}\bdeployed)\b|\b(?:quote|quotation|invoice|roster|interview|visa|passport|shift|available)\b.*\b(?:workers?|electricians?|welders?|plumbers?|staff|employees?|drivers?|hours?|applicants?)\b/i;
export function industryCommand(prompt: string) {
  return /^\/(?:checkapps|broker|industries|estate|commercial|paper|market)(?:\s|$)/i.test(
    prompt.trim(),
  );
}
export function staffingIntent(prompt: string, previous?: string) {
  if (industryCommand(prompt)) return true;
  if (/^\/(?!manpower\b|staffing\b)/i.test(prompt.trim())) return false;
  return (
    request.test(prompt.trim()) ||
    Boolean(
      previous &&
        /^(?:confirm\b|sync now|connections|policies|originals|(?:update|mark|change|save|show|find|prepare|add|list|generate|correct|export|draft|create|check|use|assign|remove|select|schedule|bill|give|set|keep|review)\b)/i.test(
          prompt.trim(),
        ),
    )
  );
}
export const resultId = (message: string) =>
  /^Manpower result #([a-f0-9-]{36})$/i.exec(message.trim())?.[1];
