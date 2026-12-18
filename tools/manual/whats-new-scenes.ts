import type { Shot } from "./manual.js";

// Each id becomes a filename stem beside the announcement's index.md.
export type AnnouncementShot = Pick<Shot, "id" | "persona" | "device" | "path" | "ready" | "act" | "mode">;

const whatsNewLink: AnnouncementShot["ready"] = page => page.getByRole("link", { name: "What’s new" });

export const announcementScenes: ReadonlyMap<string, AnnouncementShot[]> = new Map([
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
  ["collapsible-sidebar", [{
    id: "collapsed",
    persona: "member",
    act: async (page) => { await page.getByRole("button", { name: "Collapse sidebar" }).click(); },
    ready: (page) => page.getByRole("button", { name: "Expand sidebar" }),
  }]],
]);
