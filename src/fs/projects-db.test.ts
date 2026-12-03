/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import "fake-indexeddb/auto";
import { forceCloseDatabase } from "fake-indexeddb";
import { IDBPDatabase, openDB, unwrap } from "idb";
import { vi } from "vitest";
import {
  DatabaseClosedError,
  DatabaseReopenEvent,
  databaseName,
  NoSuchProjectError,
  ProjectMeta,
  ProjectsDatabase,
} from "./projects-db";

let counter = 0;
const uniqueName = () => `test-${Date.now()}-${counter++}`;

const meta = (id: string, timestamp: number, name = id): ProjectMeta => ({
  id,
  name,
  timestamp,
});
const bytes = (...values: number[]) => new Uint8Array(values);
// Typed arrays read back through fake-indexeddb under jsdom belong to another
// realm, so compare contents rather than objects.
const contents = (files: Record<string, Uint8Array>) =>
  Object.fromEntries(
    Object.entries(files).map(([name, data]) => [name, Array.from(data)])
  );

describe("databaseName", () => {
  it("is namespaced by the base path so production and beta stay apart", () => {
    expect(databaseName("local", "/")).toEqual("python-editor");
    expect(databaseName("PRODUCTION", "/v/3/")).toEqual("python-editor/v/3");
    expect(databaseName("STAGING", "/v/beta/")).toEqual("python-editor/v/beta");
  });

  it("is shared by every review build", () => {
    expect(databaseName("REVIEW", "/some-branch/")).toEqual(
      "python-editor-review"
    );
    expect(databaseName("REVIEW", "/another/")).toEqual("python-editor-review");
  });
});

describe("ProjectsDatabase", () => {
  let db: ProjectsDatabase;
  beforeEach(async () => {
    db = await ProjectsDatabase.open(uniqueName(), [0, 0]);
  });
  afterEach(() => db.close());

  it("starts empty", async () => {
    expect(await db.list()).toEqual([]);
    expect(await db.mostRecent()).toBeUndefined();
  });

  it("creates projects with files and lists them most recent first", async () => {
    await db.create(meta("a", 1), { "main.py": bytes(1) });
    await db.create(meta("b", 2), { "main.py": bytes(2), "x.py": bytes(3) });
    expect((await db.list()).map((p) => p.id)).toEqual(["b", "a"]);
    expect(await db.mostRecent()).toEqual(meta("b", 2));
    expect(contents(await db.files("b"))).toEqual({
      "main.py": [2],
      "x.py": [3],
    });
    expect(await db.fileNames("a")).toEqual(["main.py"]);
    expect(Array.from((await db.file("a", "main.py"))!)).toEqual([1]);
    expect(await db.file("a", "nope.py")).toBeUndefined();
  });

  it("update changes the given fields of a project's record", async () => {
    await db.create(meta("a", 1, "before"), { "main.py": bytes(1) });
    await db.update("a", { name: "renamed" });
    expect(await db.get("a")).toEqual(meta("a", 1, "renamed"));
    await db.update("a", { timestamp: 5 });
    expect(await db.get("a")).toEqual(meta("a", 5, "renamed"));
  });

  it("update refuses a project that does not exist", async () => {
    await expect(db.update("missing", { name: "x" })).rejects.toThrow(
      /No such project missing/
    );
  });

  it("save writes the record and file changes together", async () => {
    await db.create(meta("a", 1), { "main.py": bytes(1), "old.py": bytes(9) });
    await db.save(meta("a", 5, "renamed"), {
      writes: { "main.py": bytes(2), "new.py": bytes(3) },
      deletes: ["old.py"],
    });
    expect(await db.get("a")).toEqual(meta("a", 5, "renamed"));
    expect(contents(await db.files("a"))).toEqual({
      "main.py": [2],
      "new.py": [3],
    });
  });

  it("save refuses a project that no longer exists and writes nothing", async () => {
    await expect(
      db.save(meta("gone", 1), { writes: { "main.py": bytes(1) }, deletes: [] })
    ).rejects.toBeInstanceOf(NoSuchProjectError);
    expect(await db.get("gone")).toBeUndefined();
    expect(contents(await db.files("gone"))).toEqual({});
  });

  it("save rejects rather than throws when the connection has closed", async () => {
    await db.create(meta("a", 1), {});
    db.close();
    let result: Promise<void> | undefined;
    expect(() => {
      result = db.save(meta("a", 2), { writes: {}, deletes: [] });
    }).not.toThrow();
    await expect(result).rejects.toThrow();
  });

  it("an urgent save issues its writes without waiting to check", async () => {
    await db.create(meta("a", 1), { "main.py": bytes(1) });
    await db.save(
      meta("a", 5),
      { writes: { "main.py": bytes(2) }, deletes: [] },
      { urgent: true }
    );
    expect(await db.get("a")).toEqual(meta("a", 5));
    expect(contents(await db.files("a"))).toEqual({ "main.py": [2] });
  });

  it("save with recreate writes back a project the database no longer has", async () => {
    await db.save(
      meta("gone", 3),
      { writes: { "main.py": bytes(1) }, deletes: [] },
      { recreate: true }
    );
    expect(await db.get("gone")).toEqual(meta("gone", 3));
    expect(contents(await db.files("gone"))).toEqual({ "main.py": [1] });
  });

  describe("when the browser closes the connection", () => {
    const forceClose = (database: ProjectsDatabase) =>
      forceCloseDatabase(
        unwrap((database as unknown as { db: IDBPDatabase }).db) as never
      );
    const nextReopen = (database: ProjectsDatabase) =>
      new Promise<DatabaseReopenEvent>((resolve) =>
        database.addEventListener("reopen", resolve, { once: true })
      );

    it("reopens it", async () => {
      await db.create(meta("a", 1), { "main.py": bytes(1) });
      const reopen = nextReopen(db);
      forceClose(db);
      expect((await reopen).reopened).toEqual(true);

      await db.save(meta("a", 2), {
        writes: { "main.py": bytes(2) },
        deletes: [],
      });
      expect(contents(await db.files("a"))).toEqual({ "main.py": [2] });
    });

    it("tries again, and a save made meanwhile waits for it", async () => {
      await db.create(meta("a", 1), {});
      const open = vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
        throw new DOMException("Simulated", "AbortError");
      });
      const reopen = nextReopen(db);
      forceClose(db);

      const saved = db.save(meta("a", 2), {
        writes: { "main.py": bytes(1) },
        deletes: [],
      });

      expect((await reopen).reopened).toEqual(true);
      await saved;
      open.mockRestore();
      expect(contents(await db.files("a"))).toEqual({ "main.py": [1] });
    });

    it("a save that waited writes back a project the database no longer has", async () => {
      // Never created, as if site data was cleared before the close.
      forceClose(db);
      await db.save(meta("a", 2), {
        writes: { "main.py": bytes(1) },
        deletes: [],
      });
      expect(await db.get("a")).toEqual(meta("a", 2));
    });

    it("other operations made meanwhile wait for it", async () => {
      await db.create(meta("a", 1), { "main.py": bytes(1) });
      const open = vi.spyOn(indexedDB, "open").mockImplementationOnce(() => {
        throw new DOMException("Simulated", "AbortError");
      });
      forceClose(db);

      const listed = db.list();
      const updated = db.update("a", { name: "Renamed" });

      expect(await listed).toEqual([meta("a", 1)]);
      await updated;
      open.mockRestore();
      expect((await db.get("a"))?.name).toEqual("Renamed");
    });

    it("rejects everything with DatabaseClosedError if it cannot reopen", async () => {
      const open = vi.spyOn(indexedDB, "open").mockImplementation(() => {
        throw new DOMException("Simulated", "UnknownError");
      });
      const reopen = nextReopen(db);
      forceClose(db);
      const { reopened, error } = await reopen;
      open.mockRestore();

      expect(reopened).toEqual(false);
      expect((error as DOMException).name).toEqual("UnknownError");
      await expect(
        db.save(meta("a", 1), { writes: {}, deletes: [] })
      ).rejects.toBeInstanceOf(DatabaseClosedError);
      await expect(db.list()).rejects.toBeInstanceOf(DatabaseClosedError);
      await expect(db.create(meta("b", 1), {})).rejects.toBeInstanceOf(
        DatabaseClosedError
      );
    });
  });

  it("leaves no unhandled rejection when a request in a transaction fails", async () => {
    await db.create(meta("a", 1), {});
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", listener);
    // The next put fails as a request, as a put can when storage is full,
    // rather than as a call: it adds a key that already exists.
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value) {
      IDBObjectStore.prototype.put = put;
      return this.add(value);
    };

    await expect(db.create(meta("a", 2), {})).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 20));

    process.off("unhandledRejection", listener);
    expect(unhandled).toEqual([]);
    expect(await db.get("a")).toEqual(meta("a", 1));
  });

  it("touch makes a project the most recent", async () => {
    await db.create(meta("a", 1), {});
    await db.create(meta("b", 2), {});
    await db.touch("a", 3);
    expect((await db.mostRecent())?.id).toEqual("a");
  });

  it("duplicates a project's files under new metadata", async () => {
    await db.create(meta("a", 1), { "main.py": bytes(1) });
    await db.duplicate("a", meta("b", 2, "copy"));
    expect(await db.get("b")).toEqual(meta("b", 2, "copy"));
    expect(contents(await db.files("b"))).toEqual({ "main.py": [1] });
  });

  it("deletes a project and its files", async () => {
    await db.create(meta("a", 1), { "main.py": bytes(1), "x.py": bytes(2) });
    await db.create(meta("b", 2), { "main.py": bytes(3) });
    await db.delete("a");
    expect((await db.list()).map((p) => p.id)).toEqual(["b"]);
    expect(contents(await db.files("a"))).toEqual({});
    expect(contents(await db.files("b"))).toEqual({ "main.py": [3] });
  });

  it("rejects a database created by an incompatible version", async () => {
    const name = uniqueName();
    // Same version number, different stores: what a future schema change
    // that forgot to bump the version would look like from an old build.
    const other = await openDB(name, 1, {
      upgrade(db) {
        db.createObjectStore("something-else");
      },
    });
    other.close();
    await expect(ProjectsDatabase.open(name)).rejects.toMatchObject({
      name: "VersionError",
    });
  });

  it("loads a project's metadata and files together", async () => {
    const db = await ProjectsDatabase.open(uniqueName());
    await db.create(meta("a", 1), { "main.py": bytes(1), "x.py": bytes(2) });
    await db.create(meta("b", 2), { "main.py": bytes(3) });

    const loaded = await db.load("a");

    expect(loaded?.meta).toEqual(meta("a", 1));
    expect(contents(loaded!.files)).toEqual({ "main.py": [1], "x.py": [2] });
    expect(await db.load("missing")).toBeUndefined();
    db.close();
  });
});
