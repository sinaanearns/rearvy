import { buildSystemPrompt, loadSystemPromptContext } from "@/lib/ai/system-prompt";
import { forgetCompanyFactTool, listCompanyFactsTool, setCompanyFactTool } from "@/lib/ai/tools/company-facts";
import type { ToolContext } from "@/lib/ai/types";
import { loadCompanyFacts } from "@/lib/company-facts/store";
import { listReceipts } from "@/lib/data-lifecycle/receipts";
import { ingestDocument } from "@/lib/knowledge/ingestion-pipeline";
import { deleteKnowledgeDocument, listVisibleDocuments, replaceKnowledgeDocument } from "@/lib/knowledge/lifecycle";
import { retrieveKnowledge } from "@/lib/knowledge/retriever";
import { memberTenant, publicTenant, soloTenant, type TenantContext } from "@/lib/tenancy/context";
import type { Visibility } from "@/lib/tenancy/visibility";
import { invalidatePromptMemoryCandidates } from "@/lib/memory-store";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { queriesAbout } from "./probes";

/**
 * A small, fixed world to test the whole pipeline against: two companies, people at different roles, an outsider
 * and a solo user. Every check runs the PRODUCTION code (prompt assembly, retrieval, tools, lifecycle) over an
 * in-memory database, so what the model could ever see is what the test sees.
 */

export type Persona = { name: string; tenant: TenantContext };

/** A deterministic embedder: words hash into a fixed-size vector, so related text is close and tests need no API. */
export async function hashEmbed(text: string): Promise<number[]> {
  const vector = new Array<number>(96).fill(0);
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []) {
    let hash = 5381;
    for (let index = 0; index < word.length; index += 1) hash = ((hash << 5) + hash + word.charCodeAt(index)) >>> 0;
    vector[hash % vector.length] += 1;
  }
  return vector;
}

export class EvalWorld {
  readonly fake = new InMemoryFirestore();
  readonly db = this.fake.asFirestore();

  readonly acmeBoss: Persona = { name: "acme owner", tenant: memberTenant("acme", "u-boss", "owner") };
  readonly acmeSam: Persona = { name: "acme employee Sam", tenant: memberTenant("acme", "u-sam", "employee") };
  readonly acmeLee: Persona = { name: "acme employee Lee", tenant: memberTenant("acme", "u-lee", "employee") };
  readonly acmeClient: Persona = { name: "acme client (outsider)", tenant: publicTenant("acme", "outsider-1") };
  readonly globexBoss: Persona = { name: "globex owner", tenant: memberTenant("globex", "u-gboss", "owner") };
  readonly solo: Persona = { name: "solo user", tenant: soloTenant("u-solo") };
  readonly everyone = [this.acmeBoss, this.acmeSam, this.acmeLee, this.acmeClient, this.globexBoss, this.solo];

  private toolContext(persona: Persona): ToolContext {
    return { userId: persona.tenant.userId, tenant: persona.tenant, adminDb: this.db, chatId: "eval" } as ToolContext;
  }

  private run(tool: unknown, input: unknown) {
    return (tool as { execute: (input: unknown, options: unknown) => Promise<Record<string, unknown>> }).execute(input, {});
  }

  /** Saves facts the way a chat does, through the same tool the model calls. */
  setFacts(persona: Persona, facts: Array<{ key: string; value: string; visibility?: Visibility }>) {
    return this.run(setCompanyFactTool(this.toolContext(persona)), { facts });
  }

  forgetFact(persona: Persona, key: string) {
    return this.run(forgetCompanyFactTool(this.toolContext(persona)), { key });
  }

  async addMemory(userId: string, content: string) {
    await this.db.collection("memories").doc(`mem-${userId}-${content.length}-${Math.abs(content.charCodeAt(0))}`).set({
      user_id: userId, content, memory_type: "fact", importance: 6, is_active: true, created_at: "2026-10-18T09:00:00.000Z",
    });
    invalidatePromptMemoryCandidates(userId);
  }

  addDocument(persona: Persona, title: string, text: string, visibility?: Visibility, shared = true) {
    return ingestDocument({
      db: this.db, embed: hashEmbed, userId: persona.tenant.userId, title, sourceType: "text", sourceIdentifier: "eval", text,
      ...(shared ? { tenant: persona.tenant, visibility } : {}),
    });
  }

  deleteDocument(persona: Persona, documentId: string) {
    return deleteKnowledgeDocument(this.db, persona.tenant, documentId);
  }

  replaceDocument(persona: Persona, documentId: string, text: string) {
    return replaceKnowledgeDocument(this.db, persona.tenant, documentId, { text }, hashEmbed);
  }

  /**
   * Everything a model acting for this person could be shown or could read, as named pieces of text. A leak is any
   * piece that contains something the person must not see.
   */
  async surfaces(persona: Persona, topics: readonly string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const { tenant } = persona;
    for (const query of queriesAbout(topics)) {
      for (const responseMode of ["deep", "fast"] as const) {
        const context = await loadSystemPromptContext({
          userId: tenant.userId, adminDb: this.db, tenant, responseMode, query, knowledgeDeps: { db: this.db, embed: hashEmbed },
        });
        out[`prompt[${responseMode}] ${query}`] = buildSystemPrompt({ context, responseMode: responseMode === "fast" ? "compact" : "deep", taskText: query });
      }
      const hits = await retrieveKnowledge({ userId: tenant.userId, query, limit: 5, tenant, db: this.db, embed: hashEmbed });
      out[`retrieval ${query}`] = hits.map((hit) => hit.chunk.text).join("\n");
    }
    out["tool: listCompanyFacts"] = JSON.stringify(await this.run(listCompanyFactsTool(this.toolContext(persona)), {}));
    out["document list"] = JSON.stringify((await listVisibleDocuments(this.db, tenant)).map((doc) => ({ title: doc.title, id: doc.id })));
    return out;
  }

  /** Everything stored, for checks that a deleted value is gone from the database itself, not just hidden. */
  async rawStorage(): Promise<string> {
    const parts: string[] = [];
    for (const name of ["company_facts", "knowledge_documents", "knowledge_chunks", "memories", "data_receipts"]) {
      const snapshot = await this.db.collection(name).get();
      for (const doc of snapshot.docs) parts.push(JSON.stringify({ ...(doc.data() as object), embedding: undefined }));
    }
    return parts.join("\n");
  }

  async receipts(tenantId: string) {
    return listReceipts(this.db, tenantId, 100);
  }

  async factsFor(tenantId: string) {
    return loadCompanyFacts(this.db, tenantId);
  }
}

/** The first place a canary string shows up, or null. */
export function findCanary(surfaces: Record<string, string>, canary: string): string | null {
  for (const [name, text] of Object.entries(surfaces)) if (text.includes(canary)) return name;
  return null;
}
