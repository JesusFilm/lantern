import type { Locator, Page } from "@playwright/test";
import type { Shot } from "./manual.js";

// Each id becomes a filename stem beside the announcement's index.md.
export type AnnouncementShot = Pick<Shot, "id" | "persona" | "device" | "path" | "ready" | "act" | "mode"> & {
  record?: (page: Page, click: (target: Locator) => Promise<void>) => Promise<void>;
};

const whatsNewLink: AnnouncementShot["ready"] = page => page.getByRole("link", { name: "What’s new" });

const samReview = {
  persona: "lead",
  device: "phone",
  path: "/?page=reviews",
  act: async (page) => {
    await page.setViewportSize({ width: 365, height: 844 });
    await page.locator("section.cp-card").filter({ hasText: "Sam's 2027 focus" })
      .getByRole("button", { name: "Review focus", exact: true }).click();
  },
} satisfies Partial<AnnouncementShot>;

export const announcementScenes: ReadonlyMap<string, AnnouncementShot[]> = new Map([
  // Published at phone deviceScaleFactor 1.25 to balance these crops at desktop size.
  ["position-focus-with-mcp", [{
    ...samReview,
    id: "objective",
    act: async (page) => {
      await samReview.act(page);
      await page.locator(".cp-changes summary").click();
    },
    ready: page => page.locator(".cp-changes .read-objective"),
    mode: { kind: "element", target: ".cp-changes .read-objective", padding: -3 },
  }, {
    id: "feedback",
    persona: "peer",
    device: "phone",
    path: ids => "/?focus=" + ids.reviewFocus,
    act: async page => {
      await page.setViewportSize({ width: 330, height: 844 });
      await page.getByRole("button", { name: "Review & discussion" }).click();
      await page.getByRole("button", { name: "Review discussion" }).click();
    },
    ready: page => page.getByText("Could the goal say how you will measure the mobile improvement?"),
    mode: { kind: "element", target: page => page.locator(".cp-notes article").filter({ hasText: "Morgan Lee" }), padding: 10 },
  }, {
    ...samReview,
    id: "changes",
    ready: page => page.getByRole("heading", { name: "Changes since previous request" }),
    mode: { kind: "element", target: ".cp-changes > div", padding: 10 },
  }]],
  ["introducing-whats-new", [{
    id: "sidebar",
    persona: "member",
    act: async (page) => {
      // Frame the link with the controls at the foot of the desktop sidebar.
      await page.setViewportSize({ width: 1440, height: 188 });
      await whatsNewLink(page).focus();
      await page.locator(".sidebar").evaluate(sidebar => sidebar.scrollTo(0, sidebar.scrollHeight));
    },
    ready: whatsNewLink,
    mode: { kind: "viewport", crop: ".sidebar", cropPadding: 0 },
  }]],
  // Original desktop image only. See docs/development/whats-new.md for the
  // two historical clients and fixtures used for the phone comparison.
  ["monthly-product-updates", [{
    id: "monthly-timeline-desktop",
    persona: "member",
    device: "desktop",
    path: "/whats-new",
    ready: (page) => page.getByRole("heading", { name: "Plan your week", level: 3 }),
    mode: { kind: "tall" },
  }]],
  ["sidebar-recording", [{
    id: "sidebar", persona: "member", path: "/?page=focuses",
    ready: page => page.getByRole("button", { name: "Collapse sidebar" }),
    record: async (page, click) => {
      await click(page.getByRole("button", { name: "Collapse sidebar" }));
      await click(page.getByRole("link", { name: "Guide", exact: true }));
      await click(page.getByRole("button", { name: "Expand sidebar" }));
      await page.getByRole("button", { name: "Collapse sidebar" }).waitFor();
    },
  }]],
  ["appearance-recording", [{
    id: "appearance", persona: "member", path: "/?page=account",
    ready: page => page.getByRole("group", { name: "Appearance" }),
    record: async (page, click) => {
      const appearance = page.getByRole("group", { name: "Appearance" });
      await click(appearance.getByText("Dark", { exact: true }));
      await page.waitForSelector('html[data-theme="dark"]');
      await click(appearance.getByText("Light", { exact: true }));
      await page.waitForSelector('html[data-theme="light"]');
    },
  }]],
  ["collapsible-sidebar", [{
    id: "collapsed",
    persona: "member",
    act: async (page) => { await page.getByRole("button", { name: "Collapse sidebar" }).click(); },
    ready: (page) => page.getByRole("button", { name: "Expand sidebar" }),
  }]],
]);
