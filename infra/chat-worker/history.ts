import {recordedVoiceUrl, requestsVoiceNote} from "../../website/src/lib/chat/voice-note.ts";

export const root = "projects/demo-rearvy-dev/databases/(default)/documents";
const service = "https://firestore.googleapis.com/v1/" + root;
type Field = {stringValue?: string, timestampValue?: string, booleanValue?: boolean};
type Doc = {name: string, fields: Record<string, Field>, updateTime: string};
const str = (stringValue: string) => ({stringValue});
const stamp = (fieldPath: string) => ({fieldPath, setToServerValue: "REQUEST_TIME"});
const idOf = (doc: Doc) => doc.name.split("/").pop()!;
const time = (doc: Doc, key: string) => doc.fields[key]?.timestampValue ?? doc.fields[key]?.stringValue ?? doc.updateTime;
export class HistoryError extends Error {
  readonly status: number;
  constructor(status: number) { super("History request failed"); this.status = status; }
}
export function validId(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{1,150}$/.test(id);
}

export class History {
  protected uid: string;
  private authorization: string;
  constructor(uid: string, authorization: string) {
    this.uid = uid;
    this.authorization = authorization;
  }

  protected async request<T>(path: string, body?: object): Promise<T> {
    const res = await fetch(service + path, {
      method: body ? "POST" : "GET",
      headers: {Authorization: this.authorization, "Content-Type": "application/json"},
      body: body && JSON.stringify(body),
    });
    if (!res.ok) {
      // Preserve backpressure and authentication failures without disclosing
      // whether another account's document exists or relaying upstream details.
      const status = [403, 404].includes(res.status) ? 404
        : [401, 409, 429].includes(res.status) ? res.status : 503;
      throw new HistoryError(status);
    }
    return res.json() as Promise<T>;
  }

  protected async query(collectionId: string, fieldPath: string, value: string, limit: number, projection?: string[]) {
    const rows = await this.request<{document?: Doc}[]>(":runQuery", {structuredQuery: {
      from: [{collectionId}], limit,
      ...(projection && {select: {fields: projection.map(fieldPath => ({fieldPath}))}}),
      where: {fieldFilter: {field: {fieldPath}, op: "EQUAL", value: str(value)}},
    }});
    return rows.flatMap(row => row.document ? [row.document] : []);
  }

  private summary(doc: Doc) {
    const f = doc.fields;
    if (f.user_id?.stringValue !== this.uid) throw new HistoryError(404);
    return {id: idOf(doc), title: f.title?.stringValue || "New chat", user_id: this.uid, is_owner: true,
      updated_at: time(doc, "updated_at"), is_pinned: !!f.is_pinned?.booleanValue,
      is_group: !!f.is_group?.booleanValue, project_id: f.project_id?.stringValue ?? null};
  }

  async list() {
    const docs = await this.query("chats", "user_id", this.uid, 1000);
    const chats = docs.filter(d => !d.fields.is_archived?.booleanValue &&
      !["maria_voice","rearvy_chat","rearvy_important"].includes(d.fields.system_chat_type?.stringValue ?? "") &&
      !["Rearvy Chat","Rearvy Important"].includes(d.fields.title?.stringValue ?? ""))
      .map(d => this.summary(d)).sort((a,b) => Number(b.is_pinned)-Number(a.is_pinned) ||
        Date.parse(b.updated_at)-Date.parse(a.updated_at));
    return {chats};
  }

  async owned(id: string) {
    if (!validId(id)) throw new HistoryError(400);
    const doc = await this.request<Doc>("/chats/" + id);
    this.summary(doc);
    return doc;
  }

  async detail(id: string) {
    const chat = this.summary(await this.owned(id));
    const [legacy, rows] = await Promise.all([
      id.startsWith("edge_") ? [] : this.query("messages", "chat_id", id, 1000),
      this.request<{document?: Doc}[]>("/chats/" + id + ":runQuery", {structuredQuery: {
        from: [{collectionId: "text_turns"}], limit: 500,
        orderBy: [{field: {fieldPath: "created_at"}, direction: "DESCENDING"}],
      }}),
    ]);
    const messages = legacy.map(d => ({id: idOf(d), role: d.fields.role?.stringValue,
      content: d.fields.content?.stringValue, created_at: time(d,"created_at")}));
    for (const {document: d} of rows.reverse()) {
      if (!d) continue;
      const created_at = time(d,"created_at");
      const voiceNote = requestsVoiceNote(d.fields.question.stringValue ?? "");
      messages.push({id: idOf(d)+"-user", role:"user", content:d.fields.question.stringValue, created_at,
        ...(d.fields.recorded?.booleanValue && {metadata: {chatId: id, voiceNote: true}})},
        {id: idOf(d), role:"assistant", content:d.fields.answer.stringValue, created_at,
          ...(voiceNote && {metadata: {chatId: id, voiceNote: true}})});
    }
    return {chat, messages: messages.sort((a,b) => Date.parse(a.created_at)-Date.parse(b.created_at))};
  }

  async recording(chatId: string, turn: string) {
    await this.owned(chatId);
    const doc = await this.request<Doc>(`/chats/${chatId}/recordings/${turn}`);
    const url = recordedVoiceUrl([{type:"file", filename:"Rearvy-voice-note", url:doc.fields.audio?.stringValue}]);
    if (!url) throw new HistoryError(404);
    return url;
  }

  async voiceNote(chatId: string, messageId: string) {
    await this.owned(chatId);
    const {fields} = await this.request<Doc>(`/chats/${chatId}/text_turns/${messageId}`);
    if (!requestsVoiceNote(fields.question?.stringValue ?? "") || !fields.answer?.stringValue) {
      throw new HistoryError(404);
    }
    return fields.answer.stringValue;
  }

  async edit(id: string, body: Record<string,unknown>) {
    const doc = await this.owned(id);
    const fields: Record<string, Field> = {};
    if (typeof body.title === "string" && body.title.trim()) fields.title = str(body.title.trim().slice(0,200));
    const pin = body.action === "pin" ? body.value : body.is_pinned;
    if (typeof pin === "boolean") fields.is_pinned = {booleanValue: pin};
    if (body.action === "archive" && typeof body.value === "boolean") fields.is_archived = {booleanValue: body.value};
    if (!Object.keys(fields).length) throw new HistoryError(400);
    await this.request(":commit", {writes: [{update: {name: doc.name, fields},
      currentDocument: {updateTime: doc.updateTime}, updateMask: {fieldPaths: Object.keys(fields)},
      updateTransforms: [stamp("updated_at")]}]});
    return {chat: this.summary(await this.owned(id))};
  }

  async hasTurn(id:string,turn:string) {
    await this.owned(id);
    if (!validId(turn)) return false;
    const doc = await this.request<Doc>("/chats/"+id+"/text_turns/"+turn);
    return idOf(doc)===turn;
  }

  async save(previous: Doc | null, question: string, answer: string, turn: string, projectId?: string, recording?: string, newChatId?:string) {
    const id = previous ? idOf(previous) : newChatId ?? "edge_" + crypto.randomUUID();
    if(!validId(id)) throw new HistoryError(400);
    const name = root + "/chats/" + id;
    const chat = previous ? {
      transform: {document: name, fieldTransforms: [stamp("updated_at")]},
      currentDocument: {exists:true},
    } : {
      update: {name, fields:{user_id: str(this.uid), title:str(question.trim().slice(0,90)),
        ...(projectId && {project_id: str(projectId)})}},
      currentDocument:{exists:false}, updateTransforms:[stamp("created_at"),stamp("updated_at")],
    };
    await this.request(":commit", {writes: [chat, {
      update: {name: name + "/text_turns/" + turn, fields: {question: str(question), answer: str(answer), ...(recording && {recorded:{booleanValue:true}})}},
      currentDocument:{exists:false}, updateTransforms:[stamp("created_at")],
    }, ...(recording ? [{update:{name:name + "/recordings/" + turn, fields:{audio:str(recording)}},
      currentDocument:{exists:false}}] : [])]});
    return id;
  }
}
