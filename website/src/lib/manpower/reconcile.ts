import { need, record, type Row } from "./domain";

export const columns = [
  "id",
  "kind",
  "name",
  "skills",
  "available",
  "location",
  "status",
  "on",
];
export function cells(r: Row) {
  need(
    r.kind === "candidate" || r.kind === "placement",
    "Only candidates and placements belong in this roster.",
  );
  const values =
    r.kind === "candidate"
      ? [
          r.skills.join(" | "),
          r.available === null ? "" : String(r.available),
          r.location || "",
          "",
          "",
        ]
      : ["", "", "", r.status, r.on];
  const output = [r.id, r.kind, r.name, ...values];
  need(
    !output.some((v) => /^\s*[=+@-]/.test(v)),
    "Remove formula-like prefixes before syncing.",
  );
  return output;
}
export function parseSheet(grid: unknown[][]) {
  need(
    grid.length > 0 && grid.length <= 5001,
    "The roster must include its header and up to 5,000 data rows.",
  );
  const rows = grid.map((row) =>
    columns.map((_, i) => String(row[i] ?? "").trim()),
  );
  need(
    rows[0].every((h, i) => h === columns[i]),
    "Use this header in A1:H1: " + columns.join(", "),
  );
  const byId = new Map<string, { index: number; values: string[] }>();
  rows.slice(1).forEach((values, i) => {
    if (!values.some(Boolean)) return;
    need(
      !values.some((v) => /^[=+@-]/.test(v)),
      "Use plain values in the eight staffing columns.",
    );
    need(
      /^[a-z0-9_-]{1,100}$/i.test(values[0]) && !byId.has(values[0]),
      "A row has a missing or duplicate ID. Fix the roster and retry.",
    );
    byId.set(values[0], { index: i + 2, values });
  });
  return byId;
}
export type Outcome = {
  action: "review" | "missing" | "merge";
  next?: Row;
  output?: string[];
  reason?: string;
};
export function reconcile(
  row: Row,
  base?: string[],
  remote?: string[],
  choice?: "restore" | "useSheet" | "useRearvy",
): Outcome {
  const local = cells(row);
  if (!remote) {
    if (base && choice !== "restore")
      return {
        action: "missing",
        reason: "Row missing. Restore or unlink it.",
      };
    return { action: "merge", output: local };
  }
  if (remote[0] !== row.id || remote[1] !== row.kind)
    return { action: "review", reason: "The ID or type changed." };
  const merged = local.slice();
  for (let i = 2; i < columns.length; i++) {
    if (local[i] === remote[i] || remote[i] === base?.[i]) continue;
    if (local[i] === base?.[i] || choice === "useSheet") merged[i] = remote[i];
    else if (choice !== "useRearvy")
      return {
        action: "review",
        reason:
          columns[i] +
          " differs. Rearvy: " +
          local[i] +
          " / sheet: " +
          remote[i],
      };
  }
  if (merged.join("\0") === local.join("\0"))
    return { action: "merge", output: merged };
  const { id, version, ...data } = row;
  if (data.kind === "candidate") {
    data.name = merged[2];
    data.skills = merged[3]
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);
    need(
      ["", "true", "false"].includes(merged[4].toLowerCase()),
      "Use true, false or blank for availability.",
    );
    data.available = merged[4] ? merged[4].toLowerCase() === "true" : null;
    if (merged[5]) data.location = merged[5];
    else delete data.location;
    need(!merged[6] && !merged[7], "Edit status on a placement row.");
  } else if (data.kind === "placement") {
    need(
      merged.slice(2, 6).every((v, i) => v === local[i + 2]),
      "Change worker details on the candidate row.",
    );
    Object.assign(data, { status: merged[6], on: merged[7] });
  }
  const next = { ...record.parse(data), id, version: version + 1 };
  return { action: "merge", next, output: cells(next) };
}
