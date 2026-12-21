/**
 * (c) 2021-2022, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import {
  getIntelHexAppendedScript,
  microbitBoardId,
  MicropythonFsHex,
  IntelHexWithId,
} from "@microbit/microbit-fs";
import { fromByteArray, toByteArray } from "base64-js";
import { sortBy } from "../common/sort-util";
import { lineNumFromUint8Array } from "../common/text-util";
import { FlashDataError, BoardVersion } from "@microbit/microbit-connection";
import { Logging } from "../logging/logging";
import { MicroPythonSource } from "../micropython/micropython";
import { extractModuleData, generateId, MAIN_FILE } from "./fs-util";
import { Host } from "./host";
import { defaultInitialProject, PythonProject } from "./initial-project";
import { FSStorage } from "./storage";
import { TypedEventTarget } from "../common/events";

const commonFsSize = 20 * 1024;

const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

export interface FileVersion {
  name: string;
  version: number;
}

export interface VersionedData {
  version: number;
  data: Uint8Array;
}

export enum VersionAction {
  /**
   * Don't bump the version number.
   */
  MAINTAIN,
  /**
   * Increment the version number.
   */
  INCREMENT,
}

export interface Statistics {
  /**
   * The number of lines in main.py.
   */
  lines: number;
  /**
   * Whether main.py is unchanged from the default program.
   */
  defaultMain: boolean;
  /**
   * File count.
   */
  files: number;
  /**
   * HEX storage used.
   */
  storageUsed: number;
  /**
   * Number of files tagged with "# microbit-module:".
   */
  magicModules: number;
}

/**
 * All size-related stats will be -1 until the file system
 * has fully initialized.
 */
export interface Project {
  /**
   * An ID for the project.
   */
  id: string;

  /**
   * A user-defined name for the project.
   * Undefined if not set by the user.
   */
  name: string | undefined;

  /**
   * The files in the project.
   */
  files: FileVersion[];
}

interface FileChange {
  name: string;
  type: "create" | "delete" | "edit";
}

const byName = (files: FileVersion[]): Record<string, FileVersion> => {
  const result = Object.create(null);
  files.forEach((f) => {
    result[f.name] = f;
  });
  return result;
};

export const diff = (before: Project, after: Project): FileChange[] => {
  const result: FileChange[] = [];
  const beforeFiles = byName(before.files);
  const afterFiles = byName(after.files);
  for (const beforeVersion of before.files) {
    const afterVersion = afterFiles[beforeVersion.name];
    if (beforeVersion && !afterVersion) {
      result.push({
        name: beforeVersion.name,
        type: "delete",
      });
    } else if (
      beforeVersion &&
      afterVersion &&
      beforeVersion.version !== afterVersion.version
    ) {
      result.push({
        name: afterVersion.name,
        type: "edit",
      });
    }
  }
  for (const afterVersion of after.files) {
    const beforeVersion = beforeFiles[afterVersion.name];
    if (afterVersion && !beforeVersion) {
      result.push({
        name: afterVersion.name,
        type: "create",
      });
    }
  }
  return result;
};

export class ProjectUpdatedEvent extends Event {
  constructor(public readonly project: Project) {
    super("project_updated");
  }
}
export class TextEditEvent extends Event {
  constructor() {
    super("file_text_updated");
  }
}

class EventMap {
  "project_updated": ProjectUpdatedEvent;
  "file_text_updated": TextEditEvent;
}

export { MAIN_FILE };

export const isNameLengthValid = (filename: string): boolean =>
  // This length is enforced by the underlying FS so we check it in the UI ahead of time.
  new TextEncoder().encode(filename).length <= 120;

/**
 * The MicroPython file system adapted for convienient use from the UI.
 *
 * The record is the storage: the current project in the IndexedDB projects
 * database, session storage where that is unavailable, or memory for an
 * embedding page. A MicroPython hex file system is filled from it only when
 * hex output is needed, so switching project never waits for MicroPython to
 * download.
 *
 * We version files in a way that's designed to make UI updates simple.
 * If a UI action updates a file (e.g. load from disk) then we bump its version.
 * If the file is simply edited in the tool then we do not change its version
 * or fire any events. This plays well with uncontrolled embeddings of
 * third-party text editors.
 */
export class FileSystem extends TypedEventTarget<EventMap> {
  private initializing: Promise<void> | undefined;
  private initialized = false;
  private storage: FSStorage;
  private fileVersions: Map<string, number> = new Map();
  private _dirty: boolean = false;
  project: Project;

  constructor(
    logging: Logging,
    private host: Host,
    private microPythonSource: MicroPythonSource
  ) {
    super();
    this.storage = host.createStorage(logging);
    this.project = {
      files: [],
      id: generateId(),
      name: undefined,
    };
  }

  /**
   * Determines if the file system has changed since the last hex load.
   *
   * Changes are edits to existing files (not version updates) and
   * changes to the project name.
   */
  get dirty() {
    return this._dirty;
  }

  /**
   * Set up the project and start loading MicroPython, so the first flash or
   * save doesn't wait for it.
   *
   * Failures are retried by whatever next needs them.
   */
  async initializeInBackground() {
    this.initialize().catch(() => undefined);
    // Parsing the hexes is slow on low-end devices, so do it ahead of need.
    this.hexFileSystem().catch(() => undefined);
  }

  /**
   * The project the host supplied, if it initialized one this session, so
   * stats can tell whether the user has edited it. Projects from the
   * projects database never come this way.
   */
  private cachedInitialProject: PythonProject | undefined;

  /**
   * Set up the project in storage, from the host if it supplies one. Needs no
   * network, so a project switch can wait for it.
   */
  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }
    if (!this.initializing) {
      this.initializing = (async () => {
        try {
          this._dirty = await this.storage.isDirty();
          if (await this.host.shouldReinitializeProject(this.storage)) {
            // Do this ASAP to unblock the editor.
            this.cachedInitialProject = await this.host.createInitialProject();
            if (this.cachedInitialProject.projectName) {
              await this.setProjectName(this.cachedInitialProject.projectName);
            }
            for (const key in this.cachedInitialProject.files) {
              const content = toByteArray(this.cachedInitialProject.files[key]);
              await this.write(key, content, VersionAction.INCREMENT);
            }
            this.host.notifyReady(this);
          }
          this.initialized = true;
        } finally {
          // On failure too, or every later call would be handed this
          // attempt's failure rather than trying again.
          this.initializing = undefined;
        }
        await this.notify();
      })();
    }
    await this.initializing;
  }

  /**
   * Switch to a different backing storage, typically another project.
   *
   * The new storage is the record from here on: reads, writes and the hex
   * file system all reflect it. Versions of files present in the new storage
   * are bumped so editors showing a same-named file reload it.
   */
  async switchStorage(storage: FSStorage): Promise<void> {
    // A failed initialisation is retried later, from the new storage.
    await this.initializing?.catch(() => undefined);
    this.project = { ...this.project, id: generateId() };
    // Before any other await, so edits from here on go to the new storage.
    this.storage = storage;
    return this.adoptStorage(storage, await storage.ls());
  }

  /**
   * Switch to storage holding a later copy of the open project, such as
   * another tab has saved. Unlike switchStorage the project keeps its id and
   * only files whose content differs are bumped, so the selected file and
   * editors showing other files are left alone.
   */
  async reloadStorage(storage: FSStorage): Promise<void> {
    await this.initializing?.catch(() => undefined);
    const changed: string[] = [];
    for (const name of await storage.ls()) {
      const before = (await this.storage.exists(name))
        ? await this.storage.read(name)
        : undefined;
      if (!before || !bytesEqual(before, await storage.read(name))) {
        changed.push(name);
      }
    }
    this.storage = storage;
    return this.adoptStorage(storage, changed);
  }

  private async adoptStorage(
    storage: FSStorage,
    changed: string[]
  ): Promise<void> {
    const dirty = await storage.isDirty();
    if (this.storage !== storage) {
      // A later switch has taken over and will report its own storage.
      return;
    }
    this._dirty = dirty;
    for (const name of changed) {
      this.incrementFileVersion(name);
    }
    return this.notify();
  }

  /**
   * Update the project name.
   *
   * @param projectName New project name.
   */
  async setProjectName(projectName: string) {
    await this.storage.setProjectName(projectName);
    await this.markDirty();
    return this.notify();
  }

  private async markDirty(): Promise<void> {
    this._dirty = true;
    return this.storage.markDirty();
  }

  /**
   * Read data from a file.
   *
   * @param filename The filename.
   * @returns The data. See class comment for detail on the versioning.
   * @throws If the file does not exist.
   */
  async read(filename: string): Promise<VersionedData> {
    return {
      data: await this.storage.read(filename),
      version: this.fileVersion(filename),
    };
  }

  /**
   * Check if a file exists.
   *
   * @param filename The filename.
   * @returns The promise of existence.
   */
  async exists(filename: string): Promise<boolean> {
    return this.storage.exists(filename);
  }

  /**
   * Writes the file to storage.
   *
   * Editors perform in-place writes that maintain the file version.
   * Other UI actions increment the file version so that editors can be updated as required.
   *
   * @param filename The file to write to.
   * @param content The file content. Text will be serialized as UTF-8.
   * @param versionAction The file version update required.
   */
  async write(
    filename: string,
    content: Uint8Array | string,
    versionAction: VersionAction
  ) {
    if (typeof content === "string") {
      content = new TextEncoder().encode(content);
    }
    await this.storage.write(filename, content);
    if (versionAction === VersionAction.INCREMENT) {
      this.incrementFileVersion(filename);
      return this.notify();
    } else {
      this.dispatchTypedEvent("file_text_updated", new TextEditEvent());
      // Nothing can have changed, don't needlessly change the identity of our file objects.
      return this.markDirty();
    }
  }

  private fileVersion(filename: string): number {
    const version = this.fileVersions.get(filename);
    if (version === undefined) {
      this.incrementFileVersion(filename);
      return this.fileVersion(filename);
    }
    return version;
  }

  private incrementFileVersion(filename: string): void {
    const current = this.fileVersions.get(filename);
    this.fileVersions.set(filename, current === undefined ? 1 : current + 1);
  }

  async getPythonProject(): Promise<PythonProject> {
    const projectName = await this.storage.projectName();
    const project: PythonProject = {
      files: {},
      projectName,
    };
    for (const file of await this.storage.ls()) {
      const data = await this.storage.read(file);
      const contentAsBase64 = fromByteArray(data);
      project.files[file] = contentAsBase64;
    }
    return project;
  }

  async replaceWithMultipleFiles(project: PythonProject): Promise<void> {
    const files = Object.fromEntries(
      Object.entries(project.files).map(([name, base64]) => [
        name,
        toByteArray(base64),
      ])
    );
    await this.replaceWithFiles(project.projectName, files);
  }

  /**
   * Replace the project's files and name. For the single implicit project
   * of the iframe and session-storage cases; with the projects database an
   * import becomes a new project instead.
   */
  async replaceWithFiles(
    projectName: string | undefined,
    files: Record<string, Uint8Array>
  ): Promise<void> {
    await this.initialize();
    this.project = {
      ...this.project,
      id: generateId(),
    };
    const storage = this.storage;
    await storage.setProjectName(projectName);
    for (const name of await storage.ls()) {
      if (!(name in files)) {
        await storage.remove(name);
      }
    }
    for (const [name, content] of Object.entries(files)) {
      await storage.write(name, content);
      this.incrementFileVersion(name);
    }
    await this.clearDirty();
    return this.notify();
  }

  /**
   * The files in a hex saved by the editor, or the script appended to a hex
   * by older editors as main.py. Throws if there is neither.
   *
   * Uses a separate file system so the open project is untouched.
   */
  async filesFromHex(hex: string): Promise<Record<string, Uint8Array>> {
    const fs = await this.createInternalFileSystem();
    try {
      fs.importFilesFromHex(hex, { overwrite: true, formatFirst: true });
    } catch {
      const code = getIntelHexAppendedScript(hex);
      if (!code) {
        throw new Error("No appended code found in the hex file");
      }
      return { [MAIN_FILE]: new TextEncoder().encode(code) };
    }
    return Object.fromEntries(fs.ls().map((f) => [f, fs.readBytes(f)]));
  }

  async remove(filename: string): Promise<void> {
    await this.storage.remove(filename);
    return this.notify();
  }

  async statistics(): Promise<Statistics> {
    return this.withHexFileSystem((fs) => {
      const currentMainFile = fs.readBytes(MAIN_FILE);
      const files = fs.ls();
      let numMagicModules = 0;
      for (const file of files) {
        const text = fs.read(file);
        if (extractModuleData(text)) {
          numMagicModules++;
        }
      }
      return {
        files: files.length,
        storageUsed: fs.getStorageUsed(),
        lines: lineNumFromUint8Array(currentMainFile),
        defaultMain:
          (this.cachedInitialProject ?? defaultInitialProject).files[
            MAIN_FILE
          ] === fromByteArray(currentMainFile),
        magicModules: numMagicModules,
      };
    });
  }

  private async notify() {
    const fileNames = await this.storage.ls();
    const projectFiles = fileNames.map((name) => ({
      name,
      version: this.fileVersion(name),
    }));
    const filesSorted = sortBy(
      projectFiles,
      (f) => f.name !== MAIN_FILE,
      (f) => f.name
    );
    this.project = {
      ...this.project,
      name: await this.storage.projectName(),
      files: filesSorted,
    };
    this.dispatchTypedEvent(
      "project_updated",
      new ProjectUpdatedEvent(this.project)
    );
  }

  async toHexForSave(): Promise<string> {
    return this.withHexFileSystem((fs) => fs.getUniversalHex());
  }

  async clearDirty(): Promise<void> {
    this._dirty = false;
    return this.storage.clearDirty();
  }

  asFlashDataSource() {
    return async (boardVersion: BoardVersion) => {
      try {
        const boardId = microbitBoardId[boardVersion];
        return await this.withHexFileSystem((fs) => fs.getIntelHex(boardId));
      } catch (e: any) {
        throw new FlashDataError(e.message);
      }
    };
  }

  async files(): Promise<Record<string, Uint8Array>> {
    return filesOf(this.storage);
  }

  /**
   * Fills the shared hex file system with the current project and uses it.
   *
   * The fill and the use are synchronous, so another use can't refill it in
   * between, and the files are read from one storage, so a project switch
   * meanwhile can't mix two projects.
   */
  private async withHexFileSystem<T>(
    build: (fs: MicropythonFsHex) => T
  ): Promise<T> {
    await this.initialize();
    const fs = await this.hexFileSystem();
    const files = await filesOf(this.storage);
    fs.ls().forEach((f) => fs.remove(f));
    for (const [name, data] of Object.entries(files)) {
      fs.write(name, data);
    }
    return build(fs);
  }

  private hexFs: Promise<MicropythonFsHex> | undefined;

  private hexFileSystem(): Promise<MicropythonFsHex> {
    this.hexFs ??= this.createInternalFileSystem().catch((e) => {
      this.hexFs = undefined;
      throw e;
    });
    return this.hexFs;
  }

  private microPython: Promise<IntelHexWithId[]> | undefined;

  private createInternalFileSystem = async () => {
    // Fetched once for the open project and any hex imports; a failed fetch
    // is forgotten so the next attempt retries it.
    this.microPython ??= this.microPythonSource().catch((e) => {
      this.microPython = undefined;
      throw e;
    });
    return new MicropythonFsHex(await this.microPython, {
      maxFsSize: commonFsSize,
    });
  };
}

const filesOf = async (
  storage: FSStorage
): Promise<Record<string, Uint8Array>> => {
  const files: Record<string, Uint8Array> = {};
  for (const name of await storage.ls()) {
    files[name] = await storage.read(name);
  }
  return files;
};
