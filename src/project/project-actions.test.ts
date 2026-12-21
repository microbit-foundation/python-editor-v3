/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { ConnectionStatus } from "@microbit/microbit-connection";
import { MicrobitUSBConnection } from "@microbit/microbit-connection/usb";
import { readFileSync } from "fs";
import { IntlShape } from "react-intl";
import { ActionFeedback } from "../common/use-action-feedback";
import { Dialogs } from "../common/use-dialogs";
import { FileSystem, VersionAction } from "../fs/fs";
import { DefaultHost } from "../fs/host";
import { Logging } from "../logging/logging";
import { ProjectActions } from "./project-actions";
import { ProjectImporter } from "./project-import";

const readHex = (path: string) => readFileSync(path, { encoding: "ascii" });

/**
 * Importing rejects names this long, but projects from before it did can
 * still have them.
 */
describe("ProjectActions with an overlong file name in the project", () => {
  const setup = async () => {
    const logging = { event: vi.fn(), error: vi.fn(), log: vi.fn() };
    const fs = new FileSystem(
      logging as unknown as Logging,
      new DefaultHost(),
      async () => [
        {
          boardId: 0x9900,
          hex: readHex("src/micropython/microbit-micropython-v1.hex"),
        },
        {
          boardId: 0x9903,
          hex: readHex("src/micropython/main/microbit-micropython-v2.hex"),
        },
      ]
    );
    await fs.initialize();
    await fs.write(
      "a".repeat(121),
      new Uint8Array([1]),
      VersionAction.INCREMENT
    );

    const device = { status: ConnectionStatus.Connected, flash: vi.fn() };
    const feedback = { expectedError: vi.fn(), unexpectedError: vi.fn() };
    const dialogs = {
      show: vi.fn(),
      progress: vi.fn(),
      closeProgress: vi.fn(),
    };
    const actions = new ProjectActions(
      fs,
      device as unknown as MicrobitUSBConnection,
      feedback as unknown as ActionFeedback,
      dialogs as unknown as Dialogs,
      vi.fn(),
      {} as any,
      {} as any,
      { formatMessage: ({ id }: { id: string }) => id } as IntlShape,
      logging as unknown as Logging,
      undefined,
      {} as ProjectImporter
    );
    return { actions, device, dialogs, feedback, logging };
  };
  const hexBuildError = {
    title: "failed-to-build-hex",
    description: expect.stringContaining("is too long"),
  };

  it("explains why it cannot flash", async () => {
    const { actions, device, feedback, logging } = await setup();
    await actions.flash(undefined);
    expect(feedback.expectedError).toHaveBeenCalledWith(hexBuildError);
    expect(device.flash).not.toHaveBeenCalled();
    expect(logging.event).toHaveBeenCalledWith({
      type: "device_failure",
      detail: expect.objectContaining({ code: "flash-data" }),
    });
  });

  it("explains why it cannot save a hex", async () => {
    const { actions, dialogs, feedback } = await setup();
    await actions.save(undefined);
    expect(feedback.expectedError).toHaveBeenCalledWith(hexBuildError);
    // No point asking for a project name first.
    expect(dialogs.show).not.toHaveBeenCalled();
  });
});
