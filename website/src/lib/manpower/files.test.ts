import test from "node:test";
import assert from "node:assert/strict";
import { readStaffingFile, renderFile } from "./files";
import { createGeneratedDocumentFiles } from "../ai/document-generation";

test("CSV and Excel round trips preserve quoted names, availability and 200 candidates", async () => {
  const grid = Array.from({ length: 200 }, (_, i) => ({
    name: "Electrician, " + i,
    skills: "Testing | Wiring",
    available: true,
  }));
  for (const format of ["csv", "xlsx"]) {
    const file = await renderFile(
      { text: "Roster", grid },
      format,
      "Test Agency",
    );
    const parsed = await readStaffingFile(
      "roster." + format,
      file.bytes,
      "Acme",
    );
    assert.equal(parsed.records?.length, 200);
    assert.equal(parsed.records?.[199].name, "Electrician, 199");
    assert.deepEqual(parsed.records?.[0], {
      kind: "candidate",
      client: "Acme",
      name: "Electrician, 0",
      skills: ["Testing", "Wiring"],
      available: true,
      evidence: [],
      experience: undefined,
      contact: undefined,
      location: undefined,
    });
  }
});
test("spreadsheet exports neutralize formulas. False file types fail closed", async () => {
  const csv = await renderFile(
    { text: "Test", grid: [{ name: "=1+1" }] },
    "csv",
    "Test",
  );
  assert.match(csv.bytes.toString(), /'=1\+1/);
  await assert.rejects(
    readStaffingFile("fake.xlsx", Buffer.from("not office"), "Client"),
  );
  await assert.rejects(
    readStaffingFile("fake.pdf", Buffer.from("not pdf"), "Client"),
  );
});
test("branded PDF can be read and DOCX text extracts without sending it to a model", async () => {
  const file = await renderFile(
    { text: "Review", pdf: "# Quotation\n\n20 workers and testing rates." },
    "pdf",
    "Acme Staffing",
  );
  assert.equal(file.bytes.subarray(0, 5).toString(), "%PDF-");
  const pdf = await readStaffingFile("quote.pdf", file.bytes, "Client");
  assert.match(pdf.text!, /Acme Staffing/i);
  assert.match(pdf.text!, /20 workers/);
  const [doc] = await createGeneratedDocumentFiles({
    title: "Acme Staffing",
    markdown: "# Notice\n\nElectrician.",
    formats: ["docx"],
  });
  const word = await readStaffingFile(
    "notice.docx",
    Buffer.from(doc.base64, "base64"),
    "Client",
  );
  assert.match(word.text!, /Electrician/);
});
