/**
 * (c) 2026, Micro:bit Educational Foundation and contributors
 *
 * SPDX-License-Identifier: MIT
 */
import { expect } from "@playwright/test";
import { App } from "./app.js";
import { test } from "./app-test-fixtures.js";
import { HomePage } from "./home-page.js";

test.describe("projects page", () => {
  test.use({ autoGoto: false });

  test("shows a message when there are no projects", async ({
    projectsPage,
  }) => {
    await projectsPage.goto();
    await projectsPage.expectNoProjects();
    await projectsPage.expectToolbarHidden();
    await projectsPage.expectNoNewAccessibilityViolations();
  });

  test("goes back home", async ({ homePage, projectsPage }) => {
    await projectsPage.goto();
    await projectsPage.goHome();
    await homePage.expectOnPage();
  });

  test.describe("with projects", () => {
    test.beforeEach(async ({ app, homePage, projectsPage }) => {
      await homePage.goto();
      for (const name of ["Alpha", "Beta"]) {
        await homePage.newProject(name);
        await app.expectProjectName(name);
        await app.goHome();
        await homePage.expectOnPage();
      }
      await projectsPage.goto();
      await projectsPage.expectProjectCount(2);
    });

    test("lists most recent first and sorts by name", async ({
      projectsPage,
    }) => {
      await projectsPage.expectProjectOrder(["Beta", "Alpha"]);
      await projectsPage.expectNoNewAccessibilityViolations();
      await projectsPage.sortBy("Name");
      await projectsPage.expectProjectOrder(["Alpha", "Beta"]);
      await projectsPage.toggleSortDirection();
      await projectsPage.expectProjectOrder(["Beta", "Alpha"]);
    });

    test("searches by name", async ({ projectsPage }) => {
      await projectsPage.search("alp");
      await projectsPage.expectProjectOrder(["Alpha"]);
      await projectsPage.search("nothing here");
      await projectsPage.expectNoProjects();
      await projectsPage.clearSearch();
      await projectsPage.expectProjectCount(2);
    });

    test("a dropped hex becomes a new project open in the editor", async ({
      app,
      projectsPage,
    }) => {
      await app.dropFile("testData/1.0.1.hex", "projects-drop-target");
      await app.expectProjectName("1.0.1");
      await app.expectNoDropOverlay();
      await app.goHome();
      await projectsPage.goto();
      await projectsPage.expectProjectCount(3);
    });

    test("a dropped Python file becomes a new project", async ({
      app,
      projectsPage,
    }) => {
      await app.dropFile("testData/samplefile.py", "projects-drop-target");
      await app.expectProjectName("samplefile");
      await app.expectProjectFiles(["main.py"]);
      await projectsPage.goto();
      await projectsPage.expectProjectCount(3);
    });

    test("opens a project from its menu", async ({ app, projectsPage }) => {
      await projectsPage.cards.menuOpen("Alpha");
      await app.expectProjectName("Alpha");
    });

    test("renames, duplicates and deletes from the toolbar", async ({
      projectsPage,
    }) => {
      await projectsPage.select("Alpha");
      await projectsPage.expectToolbarVisible();
      await projectsPage.expectToolbarButtons([
        "Rename",
        "Duplicate",
        "Delete",
        "Clear",
      ]);
      await projectsPage.expectNoNewAccessibilityViolations();

      await projectsPage.toolbarRename("Gamma");
      await projectsPage.cards.expectVisible("Gamma");

      await projectsPage.toolbarDuplicate("Gamma copy");
      await projectsPage.expectProjectCount(3);

      await projectsPage.toolbarClear();
      await projectsPage.expectToolbarHidden();

      await projectsPage.select("Gamma");
      await projectsPage.select("Gamma copy");
      await projectsPage.expectToolbarButtons(["Delete 2 projects", "Clear"]);
      await projectsPage.toolbarDelete();
      await projectsPage.expectProjectOrder(["Beta"]);
    });

    test("deletes the open project and the editor moves on", async ({
      app,
      projectsPage,
    }) => {
      // Beta was created last, so it is the tab's open project.
      await projectsPage.cards.menuDelete("Beta");
      await projectsPage.expectProjectOrder(["Alpha"]);

      await app.goto();
      await app.expectProjectName("Alpha");
    });
  });
});

test.describe("projects across tabs", () => {
  test.use({ autoGoto: false });

  test("a project deleted in another tab sends the editor home", async ({
    app,
    homePage,
  }) => {
    await homePage.goto();
    await homePage.newProject("Shared");
    await app.expectProjectName("Shared");

    // Session storage is per tab, so a new tab at the editor opens the most
    // recent project: the same one.
    const otherPage = await app.context.newPage();
    const otherApp = new App(otherPage, app.context);
    await otherApp.goto();
    await otherApp.expectProjectName("Shared");

    await app.goHome();
    await homePage.cards.menuDelete("Shared");

    const otherHomePage = new HomePage(otherPage);
    await otherHomePage.expectOnPage();
    await expect(
      otherPage.getByText(
        "The project you had open was deleted in another tab or window."
      )
    ).toBeVisible();
    await otherHomePage.expectNoNewAccessibilityViolations();
    await expect(
      otherPage.getByText("Failed to save your project")
    ).toBeHidden();
  });
});

test.describe("projects while MicroPython is still downloading", () => {
  // Otherwise a service worker fetches the hexes, out of the routes' sight.
  test.use({ autoGoto: false, serviceWorkers: "block" });

  test("switching keeps each project's edits in that project", async ({
    app,
    context,
    homePage,
  }) => {
    await context.route(/microbit-micropython-v\d[^/]*\.hex/, (route) => {
      // Left unanswered, like a stalled first visit. In development the
      // hex is also imported as a module, which has to load.
      if (route.request().resourceType() !== "fetch") {
        return route.continue();
      }
    });
    await homePage.goto();
    await homePage.newProject("Alpha");
    await app.expectProjectName("Alpha");
    await app.typeInEditor("# alpha edit");
    await app.goHome();

    await homePage.newProject("Beta");
    await app.expectProjectName("Beta");
    await app.typeInEditor("# beta edit");
    await app.goHome();

    await homePage.cards.open("Alpha");
    await app.expectProjectName("Alpha");
    await app.expectEditorContainText("# alpha edit");
    await app.goHome();
    await homePage.cards.open("Beta");
    await app.expectProjectName("Beta");
    await app.expectEditorContainText("# beta edit");
  });
});
