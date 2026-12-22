/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { Box, Button, darkSurface, HStack, VStack } from "@microbit/ui";
import { css } from "styled-system/css";
import { ReactNode } from "react";
import { FormattedMessage, useIntl } from "react-intl";
import { Link as RouterLink, useNavigate } from "react-router";
import { styled } from "styled-system/jsx";
import FileDropTarget from "../common/FileDropTarget";
import { useDeployment } from "../deployment";
import { flags } from "../flags";
import SettingsMenu from "../settings/SettingsMenu";
import { createHomePageUrl } from "../urls";
import HelpMenu from "../workbench/HelpMenu";
import BackArrow from "./BackArrow";
import PageReleaseNotice from "./PageReleaseNotice";

interface DefaultPageLayoutProps {
  children: ReactNode;
  /** A back-to-home button in place of the branding. */
  backToHome?: boolean;
  onFileDrop: (files: File[]) => void;
  dropTargetTestId: string;
}

/**
 * Organisation logo, divider, product wordmark, as ml-trainer's header.
 * Sizes are the prototype's; the OSS build has only the wordmark.
 */
const Branding = () => {
  const intl = useIntl();
  const { AppLogo, OrgLogo } = useDeployment();
  return (
    <RouterLink
      to={createHomePageUrl()}
      aria-label={intl.formatMessage({ id: "home-action" })}
      className={css({
        display: "flex",
        color: "white",
        borderRadius: "md",
        outline: "none",
        userSelect: "none",
        _focusVisible: { focusRing: "outline" },
      })}
    >
      {/* Decorative: the link is named by its label. */}
      <styled.span
        aria-hidden
        display="flex"
        alignItems="center"
        gap="0.875rem"
      >
        {OrgLogo ? (
          <>
            <OrgLogo h="30px" />
            <Box h="28px" borderLeftWidth="1px" borderColor="whiteAlpha.600" />
          </>
        ) : null}
        {AppLogo ? <AppLogo h="20px" /> : null}
      </styled.span>
    </RouterLink>
  );
};

// The pages copy ml-trainer's header, whose buttons are the base preset's
// lg size with a 24px icon. This app's dense preset shrinks lg to 42px
// and the icon to 18px, so the sizes are pinned here. See the dense preset
// discussion in docs/home-page.md.
const headerButtonCss = { h: "48px", minW: "48px", fontSize: "24px" };

const BackToHomeButton = () => {
  const navigate = useNavigate();
  return (
    <Button
      variant="toolbar"
      startIcon={<BackArrow />}
      onPress={() => void navigate(createHomePageUrl())}
    >
      <FormattedMessage id="home-action" />
    </Button>
  );
};

/**
 * Full-height page with the brand header and a scrolling body, for the
 * pages outside the editor.
 */
const DefaultPageLayout = ({
  children,
  backToHome = false,
  onFileDrop,
  dropTargetTestId,
}: DefaultPageLayoutProps) => (
  <VStack
    h="100vh"
    w="100%"
    alignItems="stretch"
    gap={0}
    bg="whitesmoke"
    overflow="hidden"
  >
    <styled.header
      {...darkSurface}
      display="flex"
      alignItems="center"
      justifyContent="space-between"
      w="100%"
      px={{ base: 3, md: 5 }}
      h="64px"
      flexShrink={0}
      bg="brand.500"
      color="white"
      boxShadow="0px 4px 16px #00000033"
      zIndex={1}
    >
      {backToHome ? <BackToHomeButton /> : <Branding />}
      <HStack gap={3}>
        <SettingsMenu size="lg" variant="plain" css={headerButtonCss} />
        <HelpMenu size="lg" variant="plain" css={headerButtonCss} />
      </HStack>
    </styled.header>
    {flags.betaNotice && <PageReleaseNotice />}
    {/* Outside the scrolling element so the overlay covers the visible area
        rather than the full height of the content. */}
    <FileDropTarget
      data-testid={dropTargetTestId}
      onFileDrop={onFileDrop}
      display="flex"
      flexDirection="column"
      flexGrow={1}
      minH={0}
    >
      <Box
        position="relative"
        flexGrow={1}
        minH={0}
        display="flex"
        flexDir="column"
        overflow="auto"
      >
        {children}
      </Box>
    </FileDropTarget>
  </VStack>
);

export default DefaultPageLayout;
