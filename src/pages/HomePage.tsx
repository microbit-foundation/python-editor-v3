/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import {
  Button,
  Icon,
  IconButton,
  Text,
  TextWrap,
  TooltipButton,
  useBreakpointValue,
  VisuallyHidden,
  VStack,
} from "@microbit/ui";
import { css } from "styled-system/css";
import { styled } from "styled-system/jsx";
import { CarouselRow } from "@microbit/ui-carousel";
import { NameProjectDialog, ProjectCard } from "@microbit/ui-patterns";
import { ChangeEvent, useCallback, useRef, useState } from "react";
import {
  RiAddLine,
  RiFolderOpenLine,
  RiInformationLine,
  RiUpload2Line,
} from "react-icons/ri";
import { FormattedMessage, useIntl } from "react-intl";
import { Link as RouterLink, useNavigate } from "react-router";
import { useDeployment } from "../deployment";
import { microbitOrgMiciProjectsUrl } from "../external-links";
import { useSettings } from "../settings/settings";
import { createProjectsPageUrl } from "../urls";
import ActionCard from "./ActionCard";
import DefaultPageLayout from "./DefaultPageLayout";
import IdeaDialog from "./IdeaDialog";
import ProjectIcon from "./ProjectIcon";
import WhatsNewDialog, { useWhatsNewDialog } from "./WhatsNewDialog";
import HomepageBanner from "./HomepageBanner";
import HomepageFooter from "./HomepageFooter";
import {
  useImportProjectFiles,
  usePageProjects,
  useProjectPageActions,
  useReportCreateProjectFailure,
  useReportOpenFailure,
} from "./project-page-actions";
import {
  createHelpCards,
  createLessonCards,
  createMiciProjectCards,
  createIdeaCards,
} from "./resource-cards";

const numCardsDisplayed = 10;

const projectsRowClassName = css({ _shortHeight: { py: 4 } });

const HomePage = () => {
  const intl = useIntl();
  const [{ languageId }] = useSettings();
  const brand = useDeployment();
  const [selectedIdea, setSelectedIdea] = useState<{
    slug: string;
    title: string;
  }>();
  const selectIdea = useCallback(
    (slug: string, title: string) => setSelectedIdea({ slug, title }),
    []
  );
  const importFiles = useImportProjectFiles("home");
  const handleDrop = useCallback(
    (files: File[]) => void importFiles(files, "drop"),
    [importFiles]
  );
  useReportCreateProjectFailure();
  useReportOpenFailure();
  const [whatsNewOpen, closeWhatsNew] = useWhatsNewDialog();
  return (
    <>
      <WhatsNewDialog isOpen={whatsNewOpen} onClose={closeWhatsNew} />
      {selectedIdea && (
        <IdeaDialog
          {...selectedIdea}
          onClose={() => setSelectedIdea(undefined)}
        />
      )}
      <DefaultPageLayout
        onFileDrop={handleDrop}
        dropTargetTestId="home-drop-target"
      >
        <styled.main flexGrow={1}>
          <VisuallyHidden as="h1">
            {intl.formatMessage({ id: "app-title" })}
          </VisuallyHidden>
          <HomepageBanner />
          <ProjectsRow />
          <CarouselRow
            carouselItems={createIdeaCards(intl, selectIdea)}
            title={<FormattedMessage id="ideas-row-title" />}
            navigation
          />
          <CarouselRow
            carouselItems={createLessonCards(intl)}
            title={<FormattedMessage id="teacher-resources-row-title" />}
            navigation
          />
          <CarouselRow
            carouselItems={createMiciProjectCards(intl, languageId)}
            title={<FormattedMessage id="mici-projects-row-title" />}
            subtitle={<FormattedMessage id="mici-projects-row-subtitle" />}
            actions={
              <a
                href={microbitOrgMiciProjectsUrl(languageId)}
                className={rowLinkClassName}
              >
                <FormattedMessage id="all-projects-action" />
              </a>
            }
            navigation
          />
          <CarouselRow
            carouselItems={createHelpCards(intl, brand)}
            title={<FormattedMessage id="help-resources-row-title" />}
            navigation
          />
        </styled.main>
        <HomepageFooter />
      </DefaultPageLayout>
    </>
  );
};

const ProjectsRow = () => {
  const tooltipPlacement = useBreakpointValue<"bottom" | "right">({
    base: "bottom",
    sm: "right",
  });
  const projects = usePageProjects();
  const { actions, open, create } = useProjectPageActions("home", projects);
  const cards = [
    <NewProjectCard key="new-project" onCreate={create} />,
    ...projects.slice(0, numCardsDisplayed).map((project) => (
      <ProjectCard
        key={project.id}
        project={project}
        onOpen={open}
        onDelete={actions.delete}
        onRename={actions.rename}
        onDuplicate={actions.duplicate}
        bodyCss={{ _shortHeight: { p: 3 } }}
      >
        <ProjectIcon short />
      </ProjectCard>
    )),
    ...(projects.length > numCardsDisplayed
      ? [<ViewAllProjectsCard key="view-all" />]
      : []),
  ];
  return (
    <>
      <TextWrap>{actions.dialogs}</TextWrap>
      <CarouselRow
        carouselItems={cards}
        className={projectsRowClassName}
        title={<FormattedMessage id="my-projects-row-title" />}
        titleSuffix={
          <TooltipButton
            hasArrow
            placement={tooltipPlacement}
            label={
              <VStack textAlign="left" alignItems="flex-start" m={3}>
                <Text>
                  <FormattedMessage id="project-storage-tooltip" />
                </Text>
              </VStack>
            }
          >
            <Icon
              as={RiInformationLine}
              css={{ opacity: 0.7, width: 5, height: 5 }}
            />
          </TooltipButton>
        }
        actions={[
          <ImportProjectButton key="import" />,
          <ViewAllProjectsLink key="view-all" />,
        ]}
        navigation
      />
    </>
  );
};

const NewProjectCard = ({
  onCreate,
}: {
  onCreate: (name: string) => Promise<void>;
}) => {
  const intl = useIntl();
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const handleSave = useCallback(
    (name: string) => {
      setIsOpen(false);
      void onCreate(name);
    },
    [onCreate]
  );
  return (
    <>
      <NameProjectDialog
        isOpen={isOpen}
        onClose={close}
        onSave={handleSave}
        initialName={intl.formatMessage({ id: "untitled-project" })}
        confirmText={<FormattedMessage id="create-project-action" />}
      />
      <ActionCard onClick={() => setIsOpen(true)} icon={RiAddLine}>
        <FormattedMessage id="new-project-action" />
      </ActionCard>
    </>
  );
};

/**
 * Chooses files to import as a new project. Icon only where the row's
 * heading leaves no room for the label.
 */
const ImportProjectButton = () => {
  const intl = useIntl();
  const importFiles = useImportProjectFiles("home");
  const inputRef = useRef<HTMLInputElement>(null);
  const choose = useCallback(() => inputRef.current?.click(), []);
  const handleChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      // Clear the input so choosing the same file again triggers a change.
      e.target.value = "";
      if (files.length > 0) {
        void importFiles(files, "file_picker");
      }
    },
    [importFiles]
  );
  const label = intl.formatMessage({ id: "import-file-action" });
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        onChange={handleChange}
        data-testid="import-project-input"
      />
      <IconButton
        variant="ghost"
        aria-label={label}
        onPress={choose}
        css={{ display: { base: "inline-flex", sm: "none" } }}
      >
        <Icon as={RiUpload2Line} />
      </IconButton>
      <Button
        startIcon={<Icon as={RiUpload2Line} />}
        onPress={choose}
        css={{ display: { base: "none", sm: "inline-flex" } }}
      >
        {label}
      </Button>
    </>
  );
};

const ViewAllProjectsCard = () => {
  const navigate = useNavigate();
  return (
    <ActionCard
      onClick={() => void navigate(createProjectsPageUrl())}
      icon={RiFolderOpenLine}
    >
      <FormattedMessage id="view-all-projects" />
    </ActionCard>
  );
};

/** A text link beside a row heading. */
const rowLinkClassName = css({
  color: "brand.700",
  fontWeight: "semibold",
  borderRadius: "md",
  px: 2,
  py: 1,
  textDecoration: "none",
  _hover: { textDecoration: "underline" },
  _focusVisible: { focusRing: "outline" },
});

const ViewAllProjectsLink = () => (
  <RouterLink to={createProjectsPageUrl()} className={rowLinkClassName}>
    <FormattedMessage id="view-all-projects" />
  </RouterLink>
);

export default HomePage;
