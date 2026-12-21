/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { IntlShape } from "react-intl";
import { ActionFeedback } from "../common/use-action-feedback";
import { Dialogs } from "../common/use-dialogs";
import { FileSystem, MAIN_FILE } from "../fs/fs";
import { Logging } from "../logging/logging";
import {
  filesForNewProject,
  ProjectImporter,
  scriptAsMain,
} from "./project-import";

const text = (s: string) => new TextEncoder().encode(s);
const decode = (b: Uint8Array) => new TextDecoder().decode(b);

describe("filesForNewProject", () => {
  it("makes a single script main.py and names the project after it", () => {
    const { name, files } = filesForNewProject([
      { name: "dice.py", data: text("print('dice')") },
    ]);
    expect(name).toEqual("dice");
    expect(Object.keys(files)).toEqual([MAIN_FILE]);
    expect(decode(files[MAIN_FILE])).toEqual("print('dice')");
  });

  it("keeps a module under its own name and adds the starter main.py", () => {
    const { name, files } = filesForNewProject([
      { name: "module.py", data: text("# microbit-module: a@1.0.0\n") },
    ]);
    expect(name).toBeUndefined();
    expect(Object.keys(files).sort()).toEqual([MAIN_FILE, "module.py"]);
    expect(decode(files[MAIN_FILE])).toMatch(/from microbit import/);
  });

  it("keeps main.py when given one, with the other files alongside", () => {
    const { name, files } = filesForNewProject([
      { name: "helper.py", data: text("x = 1") },
      { name: MAIN_FILE, data: text("import helper") },
    ]);
    expect(name).toBeUndefined();
    expect(Object.keys(files).sort()).toEqual(["helper.py", MAIN_FILE]);
    expect(decode(files[MAIN_FILE])).toEqual("import helper");
  });

  it("does not guess between several scripts", () => {
    const { name, files } = filesForNewProject([
      { name: "a.py", data: text("a") },
      { name: "b.py", data: text("b") },
    ]);
    expect(name).toBeUndefined();
    expect(Object.keys(files).sort()).toEqual(["a.py", "b.py", MAIN_FILE]);
  });

  it("adds the starter main.py to a lone data file", () => {
    const { files } = filesForNewProject([
      { name: "data.txt", data: text("1,2,3") },
    ]);
    expect(Object.keys(files).sort()).toEqual(["data.txt", MAIN_FILE]);
  });
});

describe("scriptAsMain", () => {
  const names = (...inputs: Array<[name: string, data: string]>) =>
    scriptAsMain(
      inputs.map(([name, data]) => ({ name, data: text(data) }))
    ).map((f) => f.name);

  it("renames a lone script, leaving the files with it", () => {
    expect(names(["dice.py", "a"], ["data.txt", "1,2,3"])).toEqual([
      MAIN_FILE,
      "data.txt",
    ]);
  });

  it("leaves a module alone", () => {
    expect(names(["module.py", "# microbit-module: a@1.0.0\n"])).toEqual([
      "module.py",
    ]);
  });

  it("does not guess between several scripts", () => {
    expect(names(["a.py", "a"], ["b.py", "b"])).toEqual(["a.py", "b.py"]);
  });

  it("prefers a file already called main.py", () => {
    expect(names(["helper.py", "x = 1"], [MAIN_FILE, "import helper"])).toEqual(
      ["helper.py", MAIN_FILE]
    );
  });
});

describe("ProjectImporter file name length", () => {
  const setup = () => {
    const fs = {
      project: { files: [{ name: MAIN_FILE, version: 1 }] },
      dirty: false,
      write: vi.fn(),
      replaceWithFiles: vi.fn(),
    };
    const feedback = {
      closeAll: vi.fn(),
      expectedError: vi.fn(),
      unexpectedError: vi.fn(),
      success: vi.fn(),
    };
    const importer = new ProjectImporter(
      fs as unknown as FileSystem,
      undefined,
      feedback as unknown as ActionFeedback,
      { show: async () => true } as unknown as Dialogs,
      { formatMessage: ({ id }: { id: string }) => id } as IntlShape,
      { event: vi.fn() } as unknown as Logging
    );
    return { fs, feedback, importer };
  };
  const tooLong = {
    title: "load-error-title",
    description: "file-name-length",
  };
  // The limit is 120 bytes, so this is over it in only 64 characters.
  const longDataFile = "ф".repeat(60) + ".txt";
  const longScript = "a".repeat(118) + ".py";

  it("adds none of the files to the project if one name is too long", async () => {
    const { fs, feedback, importer } = setup();
    await importer.importIntoEditor(
      [new File(["1"], "ok.txt"), new File(["2"], longDataFile)],
      "file_picker"
    );
    expect(feedback.expectedError).toHaveBeenCalledWith(tooLong);
    expect(fs.write).not.toHaveBeenCalled();
  });

  it("does not make a new project if a name is too long", async () => {
    const { fs, feedback, importer } = setup();
    expect(
      await importer.importAsNewProject(
        [new File(["1"], longDataFile)],
        "file_picker",
        "home"
      )
    ).toEqual(false);
    expect(feedback.expectedError).toHaveBeenCalledWith(tooLong);
    expect(fs.replaceWithFiles).not.toHaveBeenCalled();
  });

  it("allows a long name for a script that becomes main.py", async () => {
    const { fs, feedback, importer } = setup();
    await importer.importIntoEditor(
      [new File(["1"], longScript)],
      "drop",
      true
    );
    expect(fs.write.mock.calls.map(([name]) => name)).toEqual([MAIN_FILE]);

    expect(
      await importer.importAsNewProject(
        [new File(["1"], longScript)],
        "drop",
        "home"
      )
    ).toEqual(true);
    expect(feedback.expectedError).not.toHaveBeenCalled();
  });
});
