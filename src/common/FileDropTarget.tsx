/**
 * (c) 2021, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { TextWrap } from "@microbit/ui";
import { ReactNode, useCallback, useState } from "react";
import { RiFolderOpenLine } from "react-icons/ri";
import { useIntl } from "react-intl";
import { Box, BoxProps, Center } from "styled-system/jsx";

interface FileDropTargetProps extends BoxProps {
  children: ReactNode;
  onFileDrop: (files: File[]) => void;
  "data-testid"?: string;
}

/**
 * An area that handles multiple dropped files.
 *
 * The drop overlay covers this element's box, so size it to the content it
 * wraps: the editor fills its parent, the pages grow with their content.
 */
const FileDropTarget = ({
  children,
  onFileDrop,
  "data-testid": dataTestId,
  ...props
}: FileDropTargetProps) => {
  const [dragOver, setDragOver] = useState(false);

  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLElement>) => {
      setDragOver(false);
      const files = Array.from(event.dataTransfer.files);
      if (files.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        onFileDrop(files);
      }
    },
    [onFileDrop]
  );
  const handleDragOver = useCallback((event: React.DragEvent<HTMLElement>) => {
    const hasFile = Array.from(event.dataTransfer.types).indexOf("Files") >= 0;
    if (hasFile) {
      event.preventDefault();
      setDragOver(true);
      event.dataTransfer.dropEffect = "copy";
    }
  }, []);
  const handleDragLeave = useCallback(
    (_event: React.DragEvent<HTMLElement>) => {
      setDragOver(false);
    },
    []
  );
  const intl = useIntl();
  return (
    <Box
      data-testid={dataTestId}
      onDragOver={handleDragOver}
      position="relative"
      {...props}
    >
      {dragOver && (
        <Center
          data-testid={dataTestId ? dataTestId + "-overlay" : undefined}
          onDrop={handleDrop}
          onDragLeave={handleDragLeave}
          position="absolute"
          top="0"
          left="0"
          height="100%"
          width="100%"
          // If it's not on top then we'll get unexpected leave events.
          zIndex={999999}
          backgroundColor="blackAlpha.500"
        >
          <RiFolderOpenLine
            size="25%"
            pointerEvents="none"
            aria-label={intl.formatMessage({ id: "open-file-dropped" })}
            aria-live="assertive"
          />
        </Center>
      )}
      <TextWrap as="div">{children}</TextWrap>
    </Box>
  );
};

export default FileDropTarget;
