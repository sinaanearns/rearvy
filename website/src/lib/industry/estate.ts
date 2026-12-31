import { adminDb } from "../firebase/admin";
import type { Report } from "./chat";
import { need } from "../manpower/domain";
import { resolveRealEstateWorkspace } from "../real-estate/workspace";
import { rankPropertyMatches } from "../real-estate/matching";
import {
  createRealEstateViewing,
  listRealEstateContacts,
  listRealEstateProperties,
  listRealEstateViewings,
  saveRealEstateContact,
  saveRealEstateProperty,
} from "../real-estate/store";
import type { Transaction } from "firebase-admin/firestore";

const guide = [
  "Personal real estate workspace. Replace the examples with your details.",
  "/estate lead Mira | rent | AED 95000 | Business Bay | 1",
  "/estate property Bay One | rent | AED 90000 | apartment | Business Bay | Dubai | UAE | 1",
  "/estate list",
  "/estate match LEAD_ID",
  "/estate viewing LEAD_ID PROPERTY_ID 2027-01-06T14:00:00+04:00 30 Asia/Dubai",
].join("\n");
export async function estate(
  uid: string,
  q: string,
  tx?: Transaction,
): Promise<Report> {
  const workspace = await resolveRealEstateWorkspace(
    adminDb,
    uid,
    "user:" + uid,
  );
  need(workspace.ok, "Personal workspace unavailable.");
  const scope = workspace.scope;
  if (!q || /^help$/i.test(q)) return { text: guide };
  const fields = q.split("|").map((x) => x.trim());
  const entry = /^(lead|property)\s+(.+)$/i.exec(fields[0]);
  if (entry) {
    const lead = entry[1].toLowerCase() === "lead";
    const price = /^([a-z]{3}) (\d{1,12}(?:\.\d{1,2})?)$/i.exec(
      fields[2] || "",
    );
    const mode = fields[1]?.toLowerCase();
    need(
      fields.length === (lead ? 5 : 8) &&
        fields.every((x) => x.length > 0 && x.length <= 150) &&
        price &&
        +price[2] > 0 &&
        (mode === "rent" || mode === (lead ? "buy" : "sale")) &&
        /^\d{1,2}$/.test(fields.at(-1)!),
      guide,
    );
    const name = entry[2],
      currency = price[1].toUpperCase(),
      amount = +price[2],
      bedrooms = Number(fields.at(-1));
    if (!tx)
      return {
        review: true,
        text:
          "Review personal " +
          (lead ? "lead" : "active listing") +
          " before saving.\n" +
          q,
      };
    if (lead) {
      const { contact } = await saveRealEstateContact(
        adminDb,
        scope,
        {
          fullName: name,
          roles: [mode === "rent" ? "tenant" : "buyer"],
          requirements: {
            transactionType: mode === "rent" ? "rent" : "buy",
            currency,
            maxPrice: amount,
            locations: [fields[3]],
            minBedrooms: bedrooms,
          },
        },
        tx,
      );
      return {
        text: "Saved lead " + name + ". Try /estate match " + contact.id,
        grid: [{ id: contact.id, name }],
      };
    }
    const { property } = await saveRealEstateProperty(
      adminDb,
      scope,
      {
        title: name,
        listingType: mode === "rent" ? "rent" : "sale",
        status: "active",
        currency,
        price: amount,
        propertyType: fields[3],
        addressLine: fields[4],
        city: fields[5],
        country: fields[6],
        bedrooms,
      },
      tx,
    );
    return { text: "Saved listing " + name, grid: [{ id: property.id, name }] };
  }
  const match = /^match ([\w-]+)$/i.exec(q);
  const view = /^viewing ([\w-]+) ([\w-]+) (\S+) (\d{1,3}) ([\w+/-]+)$/i.exec(
    q,
  );
  need(match || view || /^(list|briefing)$/i.test(q), guide);
  const [contacts, properties, visits] = await Promise.all([
    listRealEstateContacts(adminDb, scope, tx),
    listRealEstateProperties(adminDb, scope, tx),
    listRealEstateViewings(adminDb, scope, tx),
  ]);
  need(
    !contacts.truncated && !properties.truncated && !visits.truncated,
    "Workspace too large for a complete briefing.",
  );
  if (!match && !view)
    return {
      text: "Personal real estate briefing",
      grid: [
        ...contacts.records.map((c) => ({
          id: c.id,
          name: c.full_name,
          status: c.lead_stage,
        })),
        ...properties.records.map((p) => ({
          id: p.id,
          name: p.title,
          status: p.status,
        })),
        ...visits.records.map((v) => ({
          id: v.id,
          name: new Date(v.start_at).toISOString(),
          status: v.status,
        })),
      ],
    };
  const lead = contacts.records.find((c) => c.id === (match || view)![1]);
  need(lead, "Choose a lead from /estate list.");
  if (match) {
    const ranked = rankPropertyMatches(
      properties.records,
      lead.requirements,
      10,
    );
    return {
      text: ranked.length
        ? "Listing matches for " +
          lead.full_name +
          ". Verify gaps and availability before offering."
        : "No active listings for this transaction.",
      grid: ranked.map(({ property: p, score, gaps, reasons }) => ({
        id: p.id,
        title: p.title,
        price: p.currency + " " + p.price,
        score,
        reasons: reasons.join(", "),
        gaps: gaps.join(", "),
      })),
    };
  }
  need(view, "Choose a viewing.");
  const property = properties.records.find(
    (p) => p.id === view[2] && p.status === "active",
  );
  need(property, "Choose an active property from /estate list.");
  const start = Date.parse(view[3]),
    end = start + Number(view[4]) * 60000;
  need(
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$/.test(view[3]) &&
      start > Date.now() &&
      end > start &&
      +view[4] <= 480,
    "Use a future ISO time with offset and a duration of 1–480 minutes.",
  );
  let local = "";
  try {
    local = new Intl.DateTimeFormat("sv-SE", {
      timeZone: view[5],
      dateStyle: "short",
      timeStyle: "short",
    }).format(start);
  } catch {
    need(false, "Use an IANA timezone such as Asia/Dubai.");
  }
  need(
    local === view[3].slice(0, 16).replace("T", " "),
    "The local time and offset do not match the timezone.",
  );
  need(
    !visits.records.some(
      (v) =>
        ["confirmed", "proposed"].includes(v.status) &&
        new Date(v.start_at).getTime() < end &&
        new Date(v.end_at).getTime() > start,
    ),
    "An existing viewing overlaps this time.",
  );
  const text =
    lead.full_name +
    " at " +
    property.title +
    " on " +
    local +
    " " +
    view[5] +
    " for " +
    view[4] +
    " minutes. No calendar event or invitation.";
  const version = lead.version + "-" + property.version;
  if (!tx)
    return {
      text: "Review proposed viewing for " + text,
      review: true,
      version,
    };
  const { viewing } = await createRealEstateViewing(
    adminDb,
    scope,
    {
      contactId: lead.id,
      propertyId: property.id,
      startAt: new Date(start).toISOString(),
      endAt: new Date(end).toISOString(),
      timezone: view[5],
    },
    tx,
  );
  return {
    version,
    text: "Saved proposed viewing for " + text,
    grid: [{ id: viewing.id, status: viewing.status }],
  };
}
