import type { Firestore } from "firebase-admin/firestore";

/**
 * A small in-memory Firestore for tests that need transactional behavior.
 *
 * It models the parts the agent ledger depends on: optimistic concurrency (a
 * transaction whose reads changed under it is retried, so two racing claims
 * cannot both spend the same allowance), reads-before-writes, atomic commit,
 * and equality/range queries. It is not a general emulator; the ledger's real
 * concurrency is also exercised against the Firestore emulator.
 */

type Stored = Record<string, unknown>;
type Entry = { data: Stored; version: number };

function clone<T>(value: T): T {
  return structuredClone(value);
}

class Snapshot {
  constructor(
    readonly id: string,
    private readonly value: Stored | undefined,
    readonly ref: DocumentRef
  ) {}
  get exists() {
    return this.value !== undefined;
  }
  data() {
    return this.value ? clone(this.value) : undefined;
  }
}

class ConflictError extends Error {
  readonly code = 10;
  constructor() {
    super("Transaction conflict: a document changed since it was read.");
  }
}

export class DocumentRef {
  constructor(
    readonly db: InMemoryFirestore,
    readonly collectionName: string,
    readonly id: string
  ) {}
  get path() {
    return `${this.collectionName}/${this.id}`;
  }
  collection(name: string) {
    return new CollectionRef(this.db, this.path + "/" + name);
  }
  async get() {
    return new Snapshot(this.id, this.db.peek(this.path)?.data, this);
  }
  async set(value: Stored, options?: { merge?: boolean }) {
    this.db.write(this.path, value, options?.merge === true);
  }
  async delete() {
    this.db.remove(this.path);
  }
}

type Filter = { field: string; op: string; value: unknown };

class Query {
  constructor(
    protected readonly db: InMemoryFirestore,
    readonly collectionName: string,
    private readonly filters: Filter[] = [],
    private readonly orderField: { field: string; direction: string } | null = null,
    private readonly max: number | null = null,
    private readonly afterId: string | null = null
  ) {}
  where(field: string, op: string, value: unknown) {
    return new Query(
      this.db,
      this.collectionName,
      [...this.filters, { field, op, value }],
      this.orderField,
      this.max,
      this.afterId
    );
  }
  orderBy(field: string, direction = "asc") {
    return new Query(this.db, this.collectionName, this.filters, { field, direction }, this.max, this.afterId);
  }
  limit(value: number) {
    return new Query(this.db, this.collectionName, this.filters, this.orderField, value, this.afterId);
  }
  startAfter(snapshot: Snapshot) {
    return new Query(this.db, this.collectionName, this.filters, this.orderField, this.max, snapshot.id);
  }
  matches(data: Stored) {
    return this.filters.every(({ field, op, value }) => {
      const actual = field.split(".").reduce<unknown>(
        (current, segment) =>
          current && typeof current === "object" && !Array.isArray(current)
            ? (current as Stored)[segment]
            : undefined,
        data
      ) as string | number | undefined;
      const target = value as string | number;
      switch (op) {
        case "in":
          return Array.isArray(value) && value.includes(actual);
        case "==":
          return actual === value;
        case "<=":
          return actual !== undefined && actual <= target;
        case "<":
          return actual !== undefined && actual < target;
        case ">=":
          return actual !== undefined && actual >= target;
        case ">":
          return actual !== undefined && actual > target;
        default:
          throw new Error(`Unsupported operator ${op}`);
      }
    });
  }
  async get() {
    return this.db.runQuery(this);
  }
  run() {
    let rows = this.db
      .entries(this.collectionName)
      .filter(([, entry]) => this.matches(entry.data));
    if (this.orderField) {
      const { field, direction } = this.orderField;
      rows = rows.sort(([, a], [, b]) => {
        const left = String(a.data[field] ?? "");
        const right = String(b.data[field] ?? "");
        return direction === "desc" ? right.localeCompare(left) : left.localeCompare(right);
      });
    }
    if (this.afterId !== null) {
      const cursor = rows.findIndex(([id]) => id === this.afterId);
      if (cursor < 0) throw Error("Invalid query cursor");
      rows = rows.slice(cursor + 1);
    }
    return this.max === null ? rows : rows.slice(0, this.max);
  }
}

class CollectionRef extends Query {
  private counter = 0;
  doc(id?: string) {
    return new DocumentRef(this.db, this.collectionName, id ?? `auto_${++this.counter}_${Math.random().toString(36).slice(2, 8)}`);
  }
}

class Transaction {
  private readonly reads = new Map<string, number>();
  private readonly collectionReads = new Map<string, number>();
  private readonly writes: Array<() => void> = [];
  private wrote = false;

  constructor(private readonly db: InMemoryFirestore) {}

  async get(target: DocumentRef | Query) {
    if (this.wrote) {
      throw new Error("Firestore transactions require all reads to run before all writes.");
    }
    if (target instanceof DocumentRef) {
      this.reads.set(target.path, this.db.peek(target.path)?.version ?? 0);
      return new Snapshot(target.id, this.db.peek(target.path)?.data, target);
    }
    this.collectionReads.set(target.collectionName, this.db.collectionVersion(target.collectionName));
    return this.db.runQuery(target);
  }

  set(ref: DocumentRef, value: Stored, options?: { merge?: boolean }) {
    this.wrote = true;
    const snapshot = clone(value);
    this.writes.push(() => this.db.write(ref.path, snapshot, options?.merge === true));
    return this;
  }

  delete(ref: DocumentRef) {
    this.wrote = true;
    this.writes.push(() => this.db.remove(ref.path));
    return this;
  }

  commit() {
    for (const [path, version] of this.reads) {
      if ((this.db.peek(path)?.version ?? 0) !== version) throw new ConflictError();
    }
    for (const [name, version] of this.collectionReads) {
      if (this.db.collectionVersion(name) !== version) throw new ConflictError();
    }
    for (const write of this.writes) write();
  }
}

export class InMemoryFirestore {
  private readonly docs = new Map<string, Entry>();
  private readonly versions = new Map<string, number>();
  private clock = 0;

  collection(name: string) {
    return new CollectionRef(this, name);
  }

  batch() {
    const operations: Array<() => void> = [];
    return {
      delete: (reference: DocumentRef) => { operations.push(() => this.remove(reference.path)); },
      set: (reference: DocumentRef, value: Stored, options?: { merge?: boolean }) => {
        operations.push(() => this.write(reference.path, value, options?.merge === true));
      },
      commit: async () => { for (const operation of operations) operation(); },
    };
  }

  peek(path: string) {
    return this.docs.get(path);
  }

  entries(collectionName: string) {
    const prefix = `${collectionName}/`;
    return Array.from(this.docs.entries())
      .filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"))
      .map(([path, entry]) => [path.slice(prefix.length), entry] as const);
  }

  collectionVersion(name: string) {
    return this.versions.get(name) ?? 0;
  }

  write(path: string, value: Stored, merge: boolean) {
    const existing = this.docs.get(path);
    const data = merge && existing ? { ...existing.data, ...clone(value) } : clone(value);
    this.docs.set(path, { data, version: ++this.clock });
    const collectionName = path.slice(0, path.indexOf("/"));
    this.versions.set(collectionName, (this.versions.get(collectionName) ?? 0) + 1);
  }

  remove(path: string) {
    if (!this.docs.delete(path)) return;
    const collectionName = path.slice(0, path.indexOf("/"));
    this.versions.set(collectionName, (this.versions.get(collectionName) ?? 0) + 1);
    this.clock += 1;
  }

  runQuery(query: Query) {
    const docs = query.run().map(
      ([id, entry]) =>
        new Snapshot(id, entry.data, new DocumentRef(this, query.collectionName, id))
    );
    return { docs, size: docs.length, empty: docs.length === 0 };
  }

  async runTransaction<T>(
    handler: (transaction: Transaction) => Promise<T>,
    options: { maxAttempts?: number } = {}
  ): Promise<T> {
    const maxAttempts = options.maxAttempts ?? 5;
    for (let attempt = 1; ; attempt += 1) {
      const transaction = new Transaction(this);
      const result = await handler(transaction);
      try {
        transaction.commit();
        return result;
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt >= maxAttempts) throw error;
        // Yield so the transaction that won can finish before the retry reads.
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
  }

  /** Test helper: the stored document at `collection/id`, or undefined. */
  read(collectionName: string, id: string) {
    const entry = this.docs.get(`${collectionName}/${id}`);
    return entry ? clone(entry.data) : undefined;
  }

  /** Test helper: every document in a collection, keyed by id. */
  all(collectionName: string) {
    return Object.fromEntries(
      this.entries(collectionName).map(([id, entry]) => [id, clone(entry.data)])
    );
  }

  asFirestore() {
    return this as unknown as Firestore;
  }
}
