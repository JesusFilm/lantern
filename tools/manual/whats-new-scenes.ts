import type { Shot } from "./manual.js";

// Each id becomes a filename stem beside the announcement's index.md.
export type AnnouncementShot = Pick<Shot, "id" | "persona" | "device" | "path" | "ready" | "act" | "mode">;

export const announcementScenes: ReadonlyMap<string, AnnouncementShot[]> = new Map([
  ["introducing-whats-new", [{
    id: "sidebar",
    persona: "member",
    act: async (page) => {
      // Frame the link with the controls at the foot of the desktop sidebar.
      await page.setViewportSize({ width: 1440, height: 188 });
      await page.getByRole("link", { name: "What’s new" }).focus();
      await page.locator(".sidebar").evaluate(sidebar => sidebar.scrollTo(0, sidebar.scrollHeight));
    },
    ready: (page) => page.getByRole("link", { name: "What’s new" }),
    mode: { kind: "viewport", crop: ".sidebar", cropPadding: 0 },
  }]],
  // Only the original desktop shot is repeatable here. The comparison uses
  // matching phone captures from before (6d3ab729) and after (3a49b84) grouping.
  ["monthly-product-updates", [{
    id: "monthly-timeline-desktop",
    persona: "member",
    device: "desktop",
    path: "/whats-new",
    ready: (page) => page.getByRole("heading", { name: "Plan your week", level: 3 }),
    mode: { kind: "tall" },
  }]],
  ["collapsible-sidebar", [{
    id: "collapsed",
    persona: "member",
    act: async (page) => { await page.getByRole("button", { name: "Collapse sidebar" }).click(); },
    ready: (page) => page.getByRole("button", { name: "Expand sidebar" }),
  }]],
]);
