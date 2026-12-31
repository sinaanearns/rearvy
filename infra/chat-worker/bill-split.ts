type Turn = {role: string; content: string};

// Only an explicit equal split and its immediate adjustment are unambiguous.
// Never infer the original bill from an assistant's rounded per-person answer.
export function billSplit(turns: readonly Turn[]): string | undefined {
  const last = turns.at(-1);
  if (last?.role !== "user") return;
  const adjustment = /^(?:apply|take) (?:a )?(\d{1,3}) *(?:%|percent) discount,? (?:and )?then (?:add )?(\d{1,3}) *(?:%|percent) tax(?: to (?:that|the) total)?[.!]?(?: show (?:the )?(?:new )?total and (?:each share|per person)(?: to (?:two|2) decimals)?[.!]?)?$/i.exec(last.content.trim());
  // Maria can render a single reply as several assistant bubbles. Only
  // traverse that reply, never skip a later user instruction or system turn.
  let index = turns.length - 1;
  if (adjustment) {
    if (turns[index - 1]?.role !== "assistant") return;
    do { index--; } while (turns[index]?.role === "assistant");
  }
  const original = turns[index];
  if (original?.role !== "user") return;
  const split = /^(?:[a-z]+\d+[: ]+)?(?:please )?split (SGD|USD|EUR|GBP|INR|AED|AUD|CAD) (\d{1,8})(?:\.(\d{1,2}))? (?:equally )?(?:among|between|across) ([1-9]\d{0,3})(?: people| persons| ways)?[.?!]?$/i.exec(original.content.trim());
  if (!split) return;
  const [, currency, units, fraction = "", count] = split;
  const discount = Number(adjustment?.[1] ?? 0);
  const tax = Number(adjustment?.[2] ?? 0);
  if (discount > 100 || tax > 100) return;

  // Integer cents. Round once after both percentages, then distribute leftover cents.
  const cents = Number(units) * 100 + Number(fraction.padEnd(2, "0"));
  const total = Math.floor((cents * (100 - discount) * (100 + tax) + 5000) / 10000);
  const people = Number(count);
  const share = Math.floor(total / people);
  const extra = total % people;
  const money = (value: number) => currency.toUpperCase() + " " + (value / 100).toFixed(2);
  const allocation = extra
    ? extra + " × " + money(share + 1) + " and " + (people - extra) + " × " + money(share)
    : money(share) + " each";
  return "Total " + money(total) + ". Split " + allocation + ".";
}
