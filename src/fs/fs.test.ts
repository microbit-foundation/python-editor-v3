/**
 * @jest-environment node
 *
 * (c) 2021, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */

import * as fs from "fs";
import * as fsp from "fs/promises";
import { deferred } from "../common/deferred";
import { ConsoleLogging } from "../deployment/default/logging";
import { IntelHexWithId } from "@microbit/microbit-fs";
import { MicroPythonSource } from "../micropython/micropython";
import {
  diff,
  FileSystem,
  MAIN_FILE,
  Project,
  VersionAction,
  VersionedData,
} from "./fs";
import { DefaultHost } from "./host";
import { defaultInitialProject } from "./initial-project";
import { InMemoryFSStorage } from "./storage";

const hexes = [
  fs.readFileSync("src/micropython/microbit-micropython-v1.hex", {
    encoding: "ascii",
  }),
  fs.readFileSync("src/micropython/main/microbit-micropython-v2.hex", {
    encoding: "ascii",
  }),
];

const fsMicroPythonSource: MicroPythonSource = async () => {
  const [v1, v2] = hexes;
  return [
    {
      boardId: 0x9900,
      hex: v1,
    },
    {
      boardId: 0x9903,
      hex: v2,
    },
  ];
};

describe("Filesystem", () => {
  const logging = new ConsoleLogging();
  const host = new DefaultHost();
  let ufs = new FileSystem(logging, host, fsMicroPythonSource);
  let events: Project[] = [];

  beforeEach(() => {
    events = [];
    ufs = new FileSystem(logging, host, fsMicroPythonSource);
    ufs.addEventListener("project_updated", (e) => {
      events.push(e.project);
    });
  });

  it("has an initial blank project", async () => {
    expect(ufs.project.files).toEqual([]);
    expect(ufs.project.id).toBeDefined();
    expect(ufs.dirty).toEqual(false);

    await ufs.initialize();

    expect(ufs.dirty).toEqual(false);
    expect(ufs.project.files).toEqual([{ name: MAIN_FILE, version: 1 }]);
  });

  it("initialize", async () => {
    await ufs.initialize();

    expect(events.length).toEqual(2);
    expect(events[0].files).toEqual([{ name: MAIN_FILE, version: 1 }]);
    expect(events[1].files).toEqual([{ name: MAIN_FILE, version: 1 }]);

    expect(ufs.project.files).toEqual([{ name: MAIN_FILE, version: 1 }]);
  });

  it("can check for file existence", async () => {
    await ufs.initialize();

    expect(await ufs.exists(MAIN_FILE)).toEqual(true);
    expect(await ufs.exists("some other file")).toEqual(false);
  });

  it("can manage the project name", async () => {
    expect(ufs.dirty).toEqual(false);
    expect(ufs.project.name).toEqual(defaultInitialProject.projectName);
    await ufs.setProjectName("test 1");
    expect(ufs.dirty).toEqual(true);
    expect(ufs.project.name).toEqual("test 1");

    await ufs.initialize();

    expect(ufs.project.name).toEqual("test 1");
    await ufs.setProjectName("test 2");
    expect(ufs.project.name).toEqual("test 2");
  });

  it("can read/write files", async () => {
    await ufs.write(MAIN_FILE, "content1", VersionAction.INCREMENT);

    expect(await asString(ufs.read(MAIN_FILE))).toEqual("content1");
    expect(ufs.project.files).toEqual([{ name: MAIN_FILE, version: 1 }]);

    await ufs.write(MAIN_FILE, "content2", VersionAction.MAINTAIN);

    expect(await asString(ufs.read(MAIN_FILE))).toEqual("content2");
    expect(ufs.project.files).toEqual([{ name: MAIN_FILE, version: 1 }]);

    await ufs.write(MAIN_FILE, "content3", VersionAction.INCREMENT);

    expect(await asString(ufs.read(MAIN_FILE))).toEqual("content3");
    expect(ufs.project.files).toEqual([{ name: MAIN_FILE, version: 2 }]);
  });

  it("writes that don't increment the version mark the project as dirty", async () => {
    await ufs.write(MAIN_FILE, "content1", VersionAction.INCREMENT);
    expect(ufs.dirty).toEqual(false);
    await ufs.write(MAIN_FILE, "content1", VersionAction.MAINTAIN);
    expect(ufs.dirty).toEqual(true);
  });

  it("throws error attempting to read non-existent file", async () => {
    await expect(() => ufs.read("non-existent file")).rejects.toThrow(
      /No such file non-existent file/
    );
  });

  it("can remove files", async () => {
    await ufs.write(MAIN_FILE, "hey", VersionAction.INCREMENT);
    expect(events[0].files).toEqual([{ name: MAIN_FILE, version: 1 }]);

    await ufs.remove(MAIN_FILE);

    expect(events[1].files).toEqual([]);
    expect(await ufs.exists(MAIN_FILE)).toEqual(false);
  });

  it("can replace project with a hex", async () => {
    await ufs.initialize();

    await ufs.exists(MAIN_FILE);
    await ufs.write("other.txt", "content", VersionAction.INCREMENT);
    const originalId = ufs.project.id;

    await ufs.replaceWithFiles(
      "new project name",
      await ufs.filesFromHex(
        await fsp.readFile("testData/1.0.1.hex", { encoding: "ascii" })
      )
    );

    expect(await asString(ufs.read(MAIN_FILE))).toMatch(/PASS1/);
    // "other.txt" has gone
    expect(ufs.project.files).toEqual([{ name: MAIN_FILE, version: 2 }]);
    expect(ufs.project.name).toEqual("new project name");
    expect(ufs.project.id === originalId).toEqual(false);
  });

  it("reads the appended script of an old hex as main.py", async () => {
    const files = await ufs.filesFromHex(
      await fsp.readFile("testData/0.9.hex", { encoding: "ascii" })
    );
    expect(Object.keys(files)).toEqual([MAIN_FILE]);
    expect(new TextDecoder().decode(files[MAIN_FILE])).toMatch(/PASS2/);
  });

  it("rejects a hex with no Python", async () => {
    await expect(ufs.filesFromHex(hexes[1])).rejects.toThrow(
      "No appended code found in the hex file"
    );
  });

  it("reading a hex leaves the open project alone", async () => {
    await ufs.initialize();
    await ufs.filesFromHex(
      await fsp.readFile("testData/1.0.1.hex", { encoding: "ascii" })
    );
    expect(await asString(ufs.read(MAIN_FILE))).not.toMatch(/PASS1/);
  });

  it("can order files ascendingly according to their file names", async () => {
    await ufs.initialize();

    await ufs.write("afile.py", "content", VersionAction.INCREMENT);
    await ufs.write("zfile.py", "content", VersionAction.INCREMENT);
    await ufs.write("bfile.py", "content", VersionAction.INCREMENT);

    expect(ufs.project.files.map((f) => f.name)).toEqual([
      MAIN_FILE,
      "afile.py",
      "bfile.py",
      "zfile.py",
    ]);
  });

  it("no longer dirty if new hex loaded", async () => {
    await ufs.setProjectName("new name");
    expect(ufs.dirty).toEqual(true);

    await ufs.replaceWithFiles(
      "different name",
      await ufs.filesFromHex(
        await fsp.readFile("testData/1.0.1.hex", { encoding: "ascii" })
      )
    );

    expect(ufs.dirty).toEqual(false);
  });

  it("copes if you add new large files", async () => {
    await ufs.initialize();
    const data = new Uint8Array(100_000);
    data.fill(128);
    await ufs.write("big.dat", data, VersionAction.INCREMENT);

    // But not if you ask for the hex.
    await expect(() => ufs.toHexForSave()).rejects.toThrow(
      /There is no storage space left./
    );
  });

  it("copes if you grow existing files beyond the limit", async () => {
    await ufs.initialize();
    const data = new Uint8Array(100_000);
    data.fill(128);
    await ufs.write(MAIN_FILE, data, VersionAction.MAINTAIN);

    // But not if you ask for the hex.
    await expect(() => ufs.toHexForSave()).rejects.toThrow(
      /There is no storage space left./
    );
  });

  it("creates a universal hex for save", async () => {
    await ufs.setProjectName("test project name");
    const data = await ufs.toHexForSave();

    expect(typeof data).toEqual("string");
  });

  it("creates board-specific data for flashing V1", async () => {
    await ufs.asFlashDataSource()("V1");
  });

  it("creates board-specific data for flashing V2", async () => {
    await ufs.asFlashDataSource()("V2");
  });

  it("gives useful stats", async () => {
    expect(await ufs.statistics()).toEqual({
      files: 1,
      lines: expect.any(Number),
      defaultMain: true,
      storageUsed: 256,
      magicModules: 0,
    });

    await ufs.write(
      MAIN_FILE,
      "from __future__ import hope\ndisplay.scroll('Hello, World')\n",
      VersionAction.MAINTAIN
    );
    const data = new Uint8Array(512);
    data.fill(128);
    await ufs.write("other.dat", data, VersionAction.INCREMENT);
    const moduleData = "# microbit-module: empty@1.0.0";
    await ufs.write("magic_module.py", moduleData, VersionAction.INCREMENT);
    expect(await ufs.statistics()).toEqual({
      files: 3,
      lines: 3,
      defaultMain: false,
      storageUsed: 896,
      magicModules: 1,
    });
  });
});

describe("fs - diff", () => {
  const empty: Project = {
    name: "foo",
    id: "asdf",
    files: [],
  };
  const main1: Project = {
    name: "foo",
    id: "asdf",
    files: [{ name: "main.py", version: 1 }],
  };
  const main2: Project = {
    name: "foo",
    id: "asdf",
    files: [{ name: "main.py", version: 2 }],
  };
  const other: Project = {
    name: "foo",
    id: "asdf",
    files: [
      { name: "main.py", version: 1 },
      { name: "other.py", version: 1 },
    ],
  };
  it("no changes when no changes", () => {
    expect(diff(other, other)).toEqual([]);
  });
  it("detects create", () => {
    // We're empty on start-up
    expect(diff(empty, main1)).toEqual([{ name: "main.py", type: "create" }]);
    expect(diff(main1, other)).toEqual([{ name: "other.py", type: "create" }]);
  });
  it("detects delete", () => {
    expect(diff(other, main1)).toEqual([{ name: "other.py", type: "delete" }]);
  });
  it("detects edit", () => {
    expect(diff(main1, main2)).toEqual([{ name: "main.py", type: "edit" }]);
    expect(diff(main2, main1)).toEqual([{ name: "main.py", type: "edit" }]);
  });
});

describe("Filesystem switchStorage", () => {
  const logging = new ConsoleLogging();
  const host = new DefaultHost();
  const encode = (text: string) => new TextEncoder().encode(text);

  const otherProject = async () => {
    const storage = new InMemoryFSStorage("Other project");
    await storage.write(MAIN_FILE, encode("# other main"));
    await storage.write("helper.py", encode("# helper"));
    await storage.markDirty();
    return storage;
  };

  it("presents the new storage's files, name and dirty flag", async () => {
    const ufs = new FileSystem(logging, host, fsMicroPythonSource);
    await ufs.initialize();
    const events: Project[] = [];
    ufs.addEventListener("project_updated", (e) => {
      events.push(e.project);
    });

    const storage = await otherProject();
    await ufs.switchStorage(storage);

    expect(ufs.project.name).toEqual("Other project");
    expect(ufs.project.files.map((f) => f.name)).toEqual([
      MAIN_FILE,
      "helper.py",
    ]);
    expect(await asString(ufs.read(MAIN_FILE))).toEqual("# other main");
    expect(ufs.dirty).toEqual(true);
    expect(events).toHaveLength(1);
  });

  it("bumps versions so editors reload the same-named file", async () => {
    const ufs = new FileSystem(logging, host, fsMicroPythonSource);
    await ufs.initialize();
    const before = ufs.project.files.find((f) => f.name === MAIN_FILE)!;

    await ufs.switchStorage(await otherProject());

    const after = ufs.project.files.find((f) => f.name === MAIN_FILE)!;
    expect(after.version).toBeGreaterThan(before.version);
  });

  it("gives the project a new id", async () => {
    const ufs = new FileSystem(logging, host, fsMicroPythonSource);
    await ufs.initialize();
    const before = ufs.project.id;
    await ufs.switchStorage(await otherProject());
    expect(ufs.project.id).not.toEqual(before);
  });

  it("refills the hex file system from the new storage", async () => {
    const ufs = new FileSystem(logging, host, fsMicroPythonSource);
    await ufs.initialize();
    await ufs.switchStorage(await otherProject());

    const stats = await ufs.statistics();
    expect(stats.files).toEqual(2);
    expect(await ufs.toHexForSave()).toContain(":");
  });

  it("directs later writes and removes to the new storage only", async () => {
    const ufs = new FileSystem(logging, host, fsMicroPythonSource);
    await ufs.initialize();
    const storage = await otherProject();
    await ufs.switchStorage(storage);

    await ufs.write("new.py", "# new", VersionAction.INCREMENT);
    await ufs.remove("helper.py");

    expect(await storage.ls()).toEqual([MAIN_FILE, "new.py"]);
    const original = await new DefaultHost().createStorage(logging).ls();
    expect(original).not.toContain("new.py");
  });

  it("waits for an in-flight initialisation", async () => {
    const ufs = new FileSystem(logging, host, fsMicroPythonSource);
    const initializing = ufs.initialize();
    await ufs.switchStorage(await otherProject());
    await initializing;

    expect(ufs.project.name).toEqual("Other project");
    expect(await asString(ufs.read(MAIN_FILE))).toEqual("# other main");
    expect((await ufs.statistics()).files).toEqual(2);
  });

  it("tries loading MicroPython again after each failure, not only the first", async () => {
    let failures = 2;
    let attempts = 0;
    const ufs = new FileSystem(logging, host, async () => {
      attempts++;
      if (failures-- > 0) {
        throw new Error("Simulated MicroPython load failure");
      }
      return fsMicroPythonSource();
    });
    await expect(ufs.toHexForSave()).rejects.toThrow(/Simulated/);
    await expect(ufs.toHexForSave()).rejects.toThrow(/Simulated/);

    expect(typeof (await ufs.toHexForSave())).toEqual("string");
    expect(attempts).toEqual(3);
  });

  it("loads MicroPython in the background ahead of need", async () => {
    let attempts = 0;
    const ufs = new FileSystem(logging, host, async () => {
      attempts++;
      return fsMicroPythonSource();
    });
    await ufs.initializeInBackground();
    await ufs.toHexForSave();
    await ufs.statistics();

    expect(attempts).toEqual(1);
  });

  const pendingMicroPython = () => {
    const microPython = deferred<IntelHexWithId[]>();
    return {
      source: () => microPython.promise,
      arrive: async () => microPython.resolve(await fsMicroPythonSource()),
    };
  };

  it("switches without waiting for MicroPython, and edits go to the new storage", async () => {
    const microPython = pendingMicroPython();
    const original = new InMemoryFSStorage(undefined);
    const ufs = new FileSystem(
      logging,
      new DefaultHost(undefined, Promise.resolve(original)),
      microPython.source
    );
    await ufs.initializeInBackground();
    await ufs.initialize();
    const storage = await otherProject();

    await ufs.switchStorage(storage);
    await ufs.write(MAIN_FILE, "# typed", VersionAction.MAINTAIN);

    expect(new TextDecoder().decode(await storage.read(MAIN_FILE))).toEqual(
      "# typed"
    );
    expect(new TextDecoder().decode(await original.read(MAIN_FILE))).toEqual(
      defaultMainText
    );
    await microPython.arrive();
    expect((await ufs.statistics()).files).toEqual(2);
  });

  it("builds hex output from the project open when MicroPython arrives", async () => {
    const microPython = pendingMicroPython();
    const ufs = new FileSystem(logging, host, microPython.source);
    await ufs.initialize();
    const statistics = ufs.statistics();

    await ufs.switchStorage(await otherProject());
    await microPython.arrive();

    expect((await statistics).files).toEqual(2);
  });

  it("ends up on the last of overlapping switches", async () => {
    const ufs = new FileSystem(logging, host, fsMicroPythonSource);
    await ufs.initialize();
    const first = await otherProject();
    const last = new InMemoryFSStorage("Last project");
    await last.write(MAIN_FILE, encode("# last main"));

    await Promise.all([ufs.switchStorage(first), ufs.switchStorage(last)]);
    await ufs.write("new.py", "# new", VersionAction.INCREMENT);

    expect(ufs.project.name).toEqual("Last project");
    expect(ufs.dirty).toEqual(false);
    expect(await last.ls()).toEqual([MAIN_FILE, "new.py"]);
    expect(await first.ls()).not.toContain("new.py");
    expect((await ufs.statistics()).files).toEqual(2);
  });

  it("switches after a failed initialisation, which a retry builds from the new storage", async () => {
    let fail = true;
    const ufs = new FileSystem(logging, host, async () => {
      if (fail) {
        fail = false;
        throw new Error("Simulated MicroPython load failure");
      }
      return fsMicroPythonSource();
    });
    await ufs.initializeInBackground();

    await ufs.switchStorage(await otherProject());

    expect(ufs.project.name).toEqual("Other project");
    expect((await ufs.statistics()).files).toEqual(2);
  });
});

describe("Filesystem reloadStorage", () => {
  const logging = new ConsoleLogging();
  const host = new DefaultHost();
  const encode = (text: string) => new TextEncoder().encode(text);

  const project = async (files: Record<string, string>) => {
    const storage = new InMemoryFSStorage("Project");
    for (const [name, text] of Object.entries(files)) {
      await storage.write(name, encode(text));
    }
    return storage;
  };

  const versions = (ufs: FileSystem) =>
    Object.fromEntries(ufs.project.files.map((f) => [f.name, f.version]));

  it("keeps the project id and bumps only changed and added files", async () => {
    const ufs = new FileSystem(logging, host, fsMicroPythonSource);
    await ufs.initialize();
    await ufs.switchStorage(
      await project({ [MAIN_FILE]: "# main", "helper.py": "# helper" })
    );
    const id = ufs.project.id;
    const before = versions(ufs);

    await ufs.reloadStorage(
      await project({
        [MAIN_FILE]: "# main",
        "helper.py": "# helper changed",
        "added.py": "# added",
      })
    );

    expect(ufs.project.id).toEqual(id);
    const after = versions(ufs);
    expect(after[MAIN_FILE]).toEqual(before[MAIN_FILE]);
    expect(after["helper.py"]).toBeGreaterThan(before["helper.py"]);
    expect(after["added.py"]).toBeDefined();
    expect(await asString(ufs.read("helper.py"))).toEqual("# helper changed");
    expect((await ufs.statistics()).files).toEqual(3);
  });

  it("drops removed files", async () => {
    const ufs = new FileSystem(logging, host, fsMicroPythonSource);
    await ufs.initialize();
    await ufs.switchStorage(
      await project({ [MAIN_FILE]: "# main", "helper.py": "# helper" })
    );

    await ufs.reloadStorage(await project({ [MAIN_FILE]: "# main" }));

    expect(ufs.project.files.map((f) => f.name)).toEqual([MAIN_FILE]);
    expect((await ufs.statistics()).files).toEqual(1);
  });
});

const defaultMainText = new TextDecoder().decode(
  Uint8Array.from(atob(defaultInitialProject.files[MAIN_FILE]), (c) =>
    c.charCodeAt(0)
  )
);

const asString = async (f: Promise<VersionedData>) =>
  new TextDecoder().decode((await f).data);
