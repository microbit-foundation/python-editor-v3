/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { EditorView } from "@codemirror/view";
import { expect, it, vi } from "vitest";
import { defaultSessionSettings } from "../../settings/session-settings";
import { dndSupport, setDragContext } from "./dnd";

it("clears the original section when the editor is detached during a drag", () => {
  const section = document.createElement("section");
  const onError = vi.fn();
  const view = new EditorView({
    parent: section,
    extensions: [
      EditorView.exceptionSink.of(onError),
      dndSupport({
        sessionSettings: defaultSessionSettings,
        setSessionSettings: vi.fn(),
      }),
    ],
  });
  try {
    setDragContext({ code: "display.clear()", type: "call" });
    view.contentDOM.dispatchEvent(new Event("dragenter"));
    expect(section.classList.contains("cm-drag-in-progress")).toBe(true);

    view.dom.remove();
    view.contentDOM.dispatchEvent(new Event("dragleave"));

    expect(onError).not.toHaveBeenCalled();
    expect(section.classList.contains("cm-drag-in-progress")).toBe(false);
  } finally {
    view.destroy();
    setDragContext(undefined);
  }
});
