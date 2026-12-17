/**
 * (c) 2021, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { useMediaQuery } from "@microbit/ui";
import SendButton from "./SendButton";
import SaveMenuButton from "./SaveMenuButton";
import OpenButton from "./OpenButton";
import { widthXl } from "../common/media-queries";
import { useProjectsDatabaseActive } from "../fs/storage-status";
import React from "react";
import { HStack, styled } from "styled-system/jsx";
import { SystemStyleObject } from "styled-system/types";

interface ProjectActionBarProps {
  ref?: React.Ref<HTMLButtonElement>;
  sendButtonRef: React.RefObject<HTMLButtonElement | null>;
  "aria-label"?: string;
  css?: SystemStyleObject;
}

const ProjectActionBar = ({
  sendButtonRef,
  css: cssProp,
  ref,
  ...props
}: ProjectActionBarProps) => {
  const isWideScreen = useMediaQuery(widthXl);
  const projectsDatabaseActive = useProjectsDatabaseActive();
  const size = "lg";
  return (
    <styled.section
      {...props}
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      py="5"
      px={isWideScreen ? "10" : "5"}
      css={cssProp}
    >
      <SendButton size={size} ref={ref} sendButtonRef={sendButtonRef} />
      {projectsDatabaseActive ? (
        <SaveMenuButton size={size} />
      ) : (
        <HStack gap="2.5">
          <SaveMenuButton size={size} />
          {/* Min-width to avoid collapsing when out of space. Needs some work on responsiveness of the action bar. */}
          <OpenButton mode="button" size={size} css={{ minW: "fit-content" }} />
        </HStack>
      )}
    </styled.section>
  );
};

export default ProjectActionBar;
