/**
 * The projects database in IndexedDB.
 *
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { DBSchema, IDBPDatabase, openDB, unwrap } from "idb";
import { baseUrl } from "../base";
import { TypedEventTarget } from "../common/events";
import { Stage, stage as currentStage } from "../environment";

/**
 * Project metadata. Deliberately holds no file content so listing is cheap.
 */
export interface ProjectMeta {
  id: string;
  name: string | undefined;
  /** Last modified or opened, for ordering by recency. */
  timestamp: number;
}

/** A project as listed on the pages: its metadata plus what it contains. */
export interface ProjectListEntry extends ProjectMeta {
  fileNames: string[];
}

/**
 * A file belonging to a project, keyed by [projectId, name]: a file's name
 * is its identity within a project.
 */
export interface FileRecord {
  projectId: string;
  name: string;
  data: Uint8Array;
}

/** A project's metadata and the content of its files. */
export interface ProjectContent {
  meta: ProjectMeta;
  files: Record<string, Uint8Array>;
}

/**
 * Changes to a project's files.
 */
export interface FileChanges {
  writes: Record<string, Uint8Array>;
  deletes: string[];
}

/** The project has been deleted, most likely in another tab. */
export class NoSuchProjectError extends Error {
  constructor(id: string) {
    super(`No such project ${id}`);
    this.name = "NoSuchProjectError";
  }
}

/**
 * The browser closed the connection. Every operation rejects with this once
 * reopening has failed.
 */
export class DatabaseClosedError extends Error {
  constructor() {
    super("The browser closed the projects database connection");
    this.name = "DatabaseClosedError";
  }
}

/**
 * The browser closed the connection and the database has tried to open a
 * new one. The database may have been cleared in the meantime.
 */
export class DatabaseReopenEvent extends Event {
  constructor(
    public readonly reopened: boolean,
    /** Why reopening failed, if it did. */
    public readonly error: unknown,
    /** The page's visibility when the connection closed. */
    public readonly visibilityState: DocumentVisibilityState | undefined
  ) {
    super("reopen");
  }
}

interface DatabaseEventMap {
  reopen: DatabaseReopenEvent;
}

const PROJECTS = "projects";
const FILES = "files";
const stores = [PROJECTS, FILES] as const;

interface Schema extends DBSchema {
  [PROJECTS]: {
    key: string;
    value: ProjectMeta;
  };
  [FILES]: {
    key: [string, string];
    value: FileRecord;
    indexes: { projectId: string };
  };
}

const DB_VERSION = 1;

/**
 * Deployments share an origin, so the database name includes the base path
 * to keep production's and beta's libraries apart. Review builds all share
 * one: they are internal, and a project made on one branch is useful on the
 * next. When a schema change breaks it, StorageVersionErrorPage offers to
 * clear it.
 */
export const databaseName = (
  stage: Stage = currentStage,
  base: string = baseUrl
): string => {
  if (stage === "REVIEW") {
    return "python-editor-review";
  }
  return base === "/"
    ? "python-editor"
    : `python-editor${base.replace(/\/$/, "")}`;
};

/**
 * idb gives every transaction a promise of its completion, tx.done. A method
 * that awaits a request and throws when it fails never reaches its own
 * `await tx.done`, and the transaction's rejection would then be unhandled:
 * one more error report for a failure the caller has already been given.
 * This marks it handled. Awaiting tx.done still rejects.
 */
const handled = <T extends { done: Promise<void> }>(tx: T): T => {
  tx.done.catch(() => {});
  return tx;
};

// Chrome refuses a reopen made at once after site data is cleared.
const defaultReopenDelaysMs = [0, 500, 2000, 5000];

export class ProjectsDatabase extends TypedEventTarget<DatabaseEventMap> {
  private db!: IDBPDatabase<Schema>;
  // Settles once reopening has succeeded or given up; never rejects.
  private reopening: Promise<void> | undefined;
  // Reopening after the browser closed the connection failed.
  private lost = false;

  private constructor(
    private readonly name: string,
    private readonly reopenDelaysMs: number[]
  ) {
    super();
  }

  /**
   * Opens the database, creating it if needed.
   *
   * @param reopenDelaysMs Before each attempt to reopen the connection after
   * the browser closes it.
   * @throws a VersionError DOMException if the database exists but lacks the
   * expected stores, which means a newer version of the app created it.
   */
  static async open(
    name: string = databaseName(),
    reopenDelaysMs: number[] = defaultReopenDelaysMs
  ): Promise<ProjectsDatabase> {
    const database = new ProjectsDatabase(name, reopenDelaysMs);
    await database.connect();
    return database;
  }

  private async connect(): Promise<void> {
    const db = await openDB<Schema>(this.name, DB_VERSION, {
      upgrade(db) {
        db.createObjectStore(PROJECTS, { keyPath: "id" });
        const files = db.createObjectStore(FILES, {
          keyPath: ["projectId", "name"],
        });
        files.createIndex("projectId", "projectId");
      },
      // Not called for close().
      terminated: () => {
        this.reopening = this.reopen().finally(() => {
          this.reopening = undefined;
        });
      },
    });
    for (const store of stores) {
      if (!db.objectStoreNames.contains(store)) {
        db.close();
        throw new DOMException(
          `Database ${this.name} has no ${store} store; it was created by an incompatible version of the app`,
          "VersionError"
        );
      }
    }
    this.db = db;
  }

  /**
   * The browser closed the connection, as when site data is cleared or its
   * storage fails. Tries a few times for a new one.
   */
  private async reopen(): Promise<void> {
    const visibilityState =
      typeof document !== "undefined" ? document.visibilityState : undefined;
    let error: unknown;
    for (const delay of this.reopenDelaysMs) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        await this.connect();
        this.dispatchTypedEvent(
          "reopen",
          new DatabaseReopenEvent(true, undefined, visibilityState)
        );
        return;
      } catch (e) {
        error = e;
      }
    }
    this.lost = true;
    this.dispatchTypedEvent(
      "reopen",
      new DatabaseReopenEvent(false, error, visibilityState)
    );
  }

  close(): void {
    this.db.close();
  }

  /**
   * Waits for a reopen to finish. Only awaited while one is in progress or
   * has failed, so that otherwise transactions start as soon as before. For
   * everything but save, which has to issue its requests at once when urgent.
   *
   * @throws DatabaseClosedError if the connection could not be reopened.
   */
  private async reopened(): Promise<void> {
    await this.reopening;
    if (this.lost) {
      throw new DatabaseClosedError();
    }
  }

  private get settled(): boolean {
    return !this.reopening && !this.lost;
  }

  /** All projects, most recent first. */
  async list(): Promise<ProjectMeta[]> {
    if (!this.settled) {
      await this.reopened();
    }
    const all = await this.db.getAll(PROJECTS);
    return all.sort((a, b) => b.timestamp - a.timestamp);
  }

  /**
   * All projects with their file names, most recent first. One transaction
   * over both stores so the list is consistent and costs two reads, not one
   * per project.
   */
  async listWithFileNames(): Promise<ProjectListEntry[]> {
    if (!this.settled) {
      await this.reopened();
    }
    const tx = this.db.transaction(stores, "readonly");
    const [projects, fileKeys] = await Promise.all([
      tx.objectStore(PROJECTS).getAll(),
      tx.objectStore(FILES).getAllKeys(),
      tx.done,
    ]);
    const filesByProject = new Map<string, string[]>();
    for (const [projectId, name] of fileKeys) {
      const names = filesByProject.get(projectId) ?? [];
      names.push(name);
      filesByProject.set(projectId, names);
    }
    return projects
      .sort((a, b) => b.timestamp - a.timestamp)
      .map((p) => ({ ...p, fileNames: filesByProject.get(p.id) ?? [] }));
  }

  async get(id: string): Promise<ProjectMeta | undefined> {
    if (!this.settled) {
      await this.reopened();
    }
    return this.db.get(PROJECTS, id);
  }

  async mostRecent(): Promise<ProjectMeta | undefined> {
    return (await this.list())[0];
  }

  /** A project and its files, in one transaction so they match. */
  async load(id: string): Promise<ProjectContent | undefined> {
    if (!this.settled) {
      await this.reopened();
    }
    const tx = this.db.transaction(stores, "readonly");
    const [meta, records] = await Promise.all([
      tx.objectStore(PROJECTS).get(id),
      tx.objectStore(FILES).index("projectId").getAll(id),
      tx.done,
    ]);
    return (
      meta && {
        meta,
        files: Object.fromEntries(records.map((r) => [r.name, r.data])),
      }
    );
  }

  async files(id: string): Promise<Record<string, Uint8Array>> {
    if (!this.settled) {
      await this.reopened();
    }
    const records = await this.db.getAllFromIndex(FILES, "projectId", id);
    return Object.fromEntries(records.map((r) => [r.name, r.data]));
  }

  async fileNames(id: string): Promise<string[]> {
    if (!this.settled) {
      await this.reopened();
    }
    const keys = await this.db.getAllKeysFromIndex(FILES, "projectId", id);
    return keys.map(([, name]) => name);
  }

  async file(id: string, name: string): Promise<Uint8Array | undefined> {
    if (!this.settled) {
      await this.reopened();
    }
    return (await this.db.get(FILES, [id, name]))?.data;
  }

  /** Creates a project and its files atomically. */
  async create(
    meta: ProjectMeta,
    files: Record<string, Uint8Array>
  ): Promise<void> {
    if (!this.settled) {
      await this.reopened();
    }
    const tx = handled(this.db.transaction(stores, "readwrite"));
    await tx.objectStore(PROJECTS).put(meta);
    const fileStore = tx.objectStore(FILES);
    for (const [name, data] of Object.entries(files)) {
      await fileStore.put({ projectId: meta.id, name, data });
    }
    await tx.done;
  }

  /**
   * Changes a project's record, keeping the fields not given. For changes
   * made from the pages; the open project is written by save().
   */
  async update(
    id: string,
    changes: Partial<Omit<ProjectMeta, "id">>
  ): Promise<void> {
    if (!this.settled) {
      await this.reopened();
    }
    const tx = handled(this.db.transaction(PROJECTS, "readwrite"));
    const existing = await tx.store.get(id);
    if (!existing) {
      throw new NoSuchProjectError(id);
    }
    await tx.store.put({ ...existing, ...changes, id });
    await tx.done;
  }

  /**
   * Writes a project's record and file changes in one transaction.
   *
   * Every request is issued before this returns and none depends on a read,
   * because a write that waits for a read is lost when the page unloads: an
   * unloading page gets no further turns of the event loop. The caller
   * supplies the whole record for the same reason.
   *
   * @param urgent The page may be about to go away, so commit at once
   * rather than when the requests have finished. This gives up the check
   * that the project still exists, which needs the result of a read, so a
   * project deleted in the meantime is written back.
   * @param recreate Write the project back if the database no longer has
   * it, as after the database was cleared.
   * @throws NoSuchProjectError if the project no longer exists (unless
   * urgent or recreate), leaving nothing written.
   * @throws DatabaseClosedError if the browser closed the connection and it
   * could not be reopened. While it is being reopened a save waits, unless
   * urgent, then recreates.
   */
  save(
    project: ProjectMeta,
    changes: FileChanges,
    options: { urgent?: boolean; recreate?: boolean } = {}
  ): Promise<void> {
    if (this.reopening && !options.urgent) {
      // The database may have been cleared meanwhile. Without recreate this
      // save would find the project missing and the editor would stop saving
      // it, before the reopen's own save of the whole project could run.
      return this.reopening.then(() =>
        this.save(project, changes, { ...options, recreate: true })
      );
    }
    const { writes, deletes } = changes;
    const { urgent = false, recreate = false } = options;
    return new Promise((resolve, reject) => {
      if (this.lost) {
        reject(new DatabaseClosedError());
        return;
      }
      // The plain transaction, not idb's wrapper: its promise of completion
      // would be an unhandled rejection on the abort below. Opened in here
      // so that failing to, as when the browser has closed the connection,
      // is a rejection like any other failure.
      const tx = unwrap(this.db).transaction(stores, "readwrite");
      let missing = false;
      tx.oncomplete = () => resolve();
      tx.onabort = () =>
        reject(
          missing
            ? new NoSuchProjectError(project.id)
            : tx.error ?? new DOMException("Transaction aborted", "AbortError")
        );
      try {
        const projects = tx.objectStore(PROJECTS);
        if (!urgent && !recreate) {
          const existing = projects.getKey(project.id);
          existing.onsuccess = () => {
            if (existing.result === undefined) {
              missing = true;
              tx.abort();
            }
          };
        }
        projects.put(project);
        const fileStore = tx.objectStore(FILES);
        for (const [name, data] of Object.entries(writes)) {
          fileStore.put({ projectId: project.id, name, data });
        }
        for (const name of deletes) {
          fileStore.delete([project.id, name]);
        }
        // Missing from Safari before 15, where the transaction commits once
        // its requests finish, if the page lasts that long.
        if (urgent && "commit" in tx) {
          tx.commit();
        }
      } catch (e) {
        // A request that could not even be made, such as data that cannot
        // be stored. Without this the requests before it would commit.
        tx.abort();
        throw e;
      }
    });
  }

  /** Marks a project as the most recent. */
  async touch(id: string, timestamp: number = Date.now()): Promise<void> {
    await this.update(id, { timestamp });
  }

  async duplicate(sourceId: string, meta: ProjectMeta): Promise<void> {
    await this.create(meta, await this.files(sourceId));
  }

  async delete(id: string): Promise<void> {
    if (!this.settled) {
      await this.reopened();
    }
    const tx = handled(this.db.transaction(stores, "readwrite"));
    await tx.objectStore(PROJECTS).delete(id);
    const fileStore = tx.objectStore(FILES);
    for (const key of await fileStore.index("projectId").getAllKeys(id)) {
      await fileStore.delete(key);
    }
    await tx.done;
  }
}
