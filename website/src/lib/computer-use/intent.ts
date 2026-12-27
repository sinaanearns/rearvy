export function isComputerTaskIntent(text: string): boolean {
  if (/^(?:what is|explain|how (?:do|can|does)|tell me about|can (?:rearvy|agent s))\b/i.test(text.trim())) return false;
  return /\b(?:click|double.?click|right.?click|scroll|drag|press|type into|fill in|use (?:my|the) (?:computer|desktop)|control (?:my|the) (?:computer|desktop))\b/i.test(text)
    || /\b(?:open|launch|switch to|close|quit|exit|minimi[sz]e|maximi[sz]e|go to|reload|refresh)\b.{0,100}\b(?:app|apps|window|windows|tab|tabs|browser|chrome|edge|firefox|notepad|excel|word|outlook|settings|calculator|spotify|vs ?code|file explorer|whatsapp|slack|discord|teams|zoom|gmail|youtube|notion|figma|terminal|dialog|popup|pop-up|menu|button)\b/i.test(text)
    || /\b(?:using|with|via) (?:my |the )?mouse\b/i.test(text)
    || /\b(?:on|using|in) (?:my |the )?(?:desktop|computer|screen)\b/i.test(text) && /\b(?:create|edit|save|open|find|write|show|move|copy)\b/i.test(text);
}
