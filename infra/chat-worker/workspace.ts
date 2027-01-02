import {RecallHistory} from "./recall.ts";
import {HistoryError, root, validId} from "./history.ts";

type Body = Record<string, unknown>;
type Fields = Record<string, {stringValue?: string, booleanValue?: boolean, timestampValue?: string}>;
const str = (stringValue: string) => ({stringValue});
const stamp = (fieldPath: string) => ({fieldPath, setToServerValue: "REQUEST_TIME"});
function required(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new HistoryError(400);
  return value.trim();
}

export function workspaceRoute(path: string) {
  return /^\/api\/(insights\/overview|dashboard\/projects|assistant\/alerts(?:\/[\w-]{1,150})?|integrations\/(connected|claude)|knowledge(?:\/search)?|memories|audio\/transcribe)$/.test(path);
}

export class Workspace extends RecallHistory {
  private async rows(collection: string, fields: string[], limit = 100) {
    const docs = await this.query(collection, "user_id", this.uid, limit, ["user_id", ...fields]);
    return docs.map(doc => {
      if (doc.fields.user_id?.stringValue !== this.uid) throw new HistoryError(403);
      const data: Record<string, string | boolean | undefined> = {};
      for (const key of fields) {
        const value = doc.fields[key];
        data[key] = value?.stringValue ?? value?.timestampValue ?? value?.booleanValue;
      }
      return {id: doc.name.split("/").pop()!, data};
    });
  }

  async checkProject(id: unknown) {
    if (id == null) return undefined;
    if (!validId(id)) throw new HistoryError(400);
    const doc = await this.request<{fields: Fields}>("/projects/" + id);
    if (doc.fields.user_id?.stringValue !== this.uid) throw new HistoryError(404);
    return id;
  }

  private async create(collection: string, fields: Fields) {
    const id = "edge_" + crypto.randomUUID();
    await this.request(":commit", {writes: [{
      update: {name: root + "/" + collection + "/" + id, fields: {...fields, user_id: str(this.uid)}},
      currentDocument: {exists:false}, updateTransforms:[stamp("created_at"),stamp("updated_at")]
    }]});
    return id;
  }

  async read(path: string) {
    switch (path) {
      case "/api/dashboard/projects": {
        const rows = await this.rows("projects", ["name","description","is_archived"]);
        return {projects: rows.filter(r => !r.data.is_archived).map(({id,data}) => ({id,name:data.name,description:data.description}))};
      }
      case "/api/insights/overview": {
        const [apps, sites, projects] = await Promise.all([
          this.rows("integrations", ["provider","status"]),
          this.rows("websites", ["name","domain","is_active"]),
          this.rows("projects", ["is_archived"])
        ]);
        const connected = [
          ...apps.map(({data:d}) => ({provider:d.provider || "App",status:d.status || "attention"})),
          ...sites.map(({data:d}) => ({provider:d.name || d.domain || "Website",status:d.is_active === false ? "inactive" : "connected"}))
        ];
        const active = projects.filter(({data}) => !data.is_archived).length;
        const scope = projects.length === 100 ? " in the first 100 records" : "";
        return {connected,summary:`Workspace snapshot: ${active} unarchived project${active === 1 ? "" : "s"}${scope}. Revenue and order data are unavailable.`};
      }
      case "/api/integrations/connected": {
        const [apps, sites] = await Promise.all([
          this.rows("integrations", ["provider","provider_account_name","status","last_synced_at"]),
          this.rows("websites", ["name","domain","is_active"])
        ]);
        return {
          integrations: apps.map(({id,data:d}) => ({id,provider:d.provider,accountName:d.provider_account_name,
            status:d.status || "attention",lastSyncedAt:d.last_synced_at})),
          websites: sites.map(({id,data:d}) => ({id,name:d.name,domain:d.domain,isActive:d.is_active !== false}))
        };
      }
      case "/api/integrations/claude":
        // This deployment has no Claude credential broker.
        return {available:false, linked:false, canManage:false};
      case "/api/assistant/alerts": {
        const alerts = await this.rows("assistant_alerts", ["title","summary","source","severity","chat_id","project_id","message_id","message_text","is_read","read_at","created_at","updated_at"], 50);
        alerts.sort((a,b) => String(b.data.created_at).localeCompare(String(a.data.created_at)));
        return {alerts: alerts.map(({id,data}) => ({
          ...data,id,user_id:this.uid,chat_id:data.chat_id ?? null,project_id:data.project_id ?? null,
          message_id:data.message_id ?? null,message_text:data.message_text ?? data.summary ?? "",
          read_at:data.read_at ?? null,updated_at:data.updated_at ?? data.created_at,
          is_read:data.is_read === true,source:data.source ?? "Rearvy",summary:data.summary ?? "",
          severity:data.severity ?? "info"
        }))};
      }
      case "/api/knowledge":
        return (await this.rows("knowledge_documents", ["title","source_type","created_at"]))
          .map(({id,data:d}) => ({id,title:d.title,sourceType:d.source_type,created_at:d.created_at}));
      default: throw new HistoryError(405);
    }
  }

  async write(path: string, method: string, body: Body) {
    if (!body || typeof body !== "object") throw new HistoryError(400);
    if (method === "PATCH" && path === "/api/assistant/alerts") {
      if (!validId(body.id) || body.isRead !== true) throw new HistoryError(400);
      path += "/" + body.id;
      body = {is_read:true};
    }
    if (method === "PATCH" && path.startsWith("/api/assistant/alerts/") && body.is_read === true) {
      const id = path.split("/").pop();
      if (!validId(id)) throw new HistoryError(400);
      await this.request(":commit", {writes:[{update:{name:root+"/assistant_alerts/"+id,
        fields:{is_read:{booleanValue:true}}},updateMask:{fieldPaths:["is_read"]},currentDocument:{exists:true}}]});
      return {id,is_read:true};
    }
    if (method !== "POST") throw new HistoryError(405);
    const project = await this.checkProject(body.projectId);
    const scope: Fields = project ? {project_id:str(project)} : {};
    switch(path) {
      case "/api/dashboard/projects": {
        const name = required(body.name,120);
        const description = body.description == null ? "" : required(body.description,2000);
        const id = await this.create("projects",{name:str(name),description:str(description)});
        return {id,project:{id,name,description}};
      }
      case "/api/memories":
        return {id:await this.create("memories",{...scope,content:str(required(body.content,4000))})};
      case "/api/knowledge":
        return {id:await this.create("knowledge_documents",{...scope,title:str(required(body.title,200)),
          content:str(required(body.text,24000)),source_type:str("text")})};
      case "/api/knowledge/search": {
        const words = [...new Set(required(body.query,300).toLowerCase().split(/\s+/))];
        const docs = await this.rows("knowledge_documents", ["title","content","text","project_id"]);
        return docs.filter(({data:d}) => d.project_id === project).map(({id,data:d}) => {
          const content = String(d.content || d.text || "");
          const text = (String(d.title || "") + " " + content).toLowerCase();
          const score = words.filter(word => text.includes(word)).length / words.length;
          return {id,title:d.title,content:content.slice(0,2000),score};
        }).filter(row => row.score > 0).sort((a,b) => b.score-a.score).slice(0,5);
      }
      default: throw new HistoryError(405);
    }
  }
}
