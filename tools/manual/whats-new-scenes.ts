import type { Shot } from "./manual.js";

// Each id becomes a filename stem beside the announcement's index.md.
export type AnnouncementShot = Pick<Shot, "id" | "persona" | "device" | "path" | "ready" | "act" | "mode">;

export const announcementScenes: ReadonlyMap<string, AnnouncementShot[]> = new Map([
  ["introducing-whats-new", [{
    id: "example",
    persona: "member",
    device: "phone",
    path: "/whats-new#weekly-goals",
    ready: (page) => page.getByRole("heading", { name: "Plan your week", level: 3 }),
    mode: { kind: "element", target: "#weekly-goals" },
  }]],
  ["monthly-product-updates", [{
    id: "monthly-timeline",
    persona: "member",
    device: "phone",
    path: "/whats-new",
    ready: (page) => page.getByRole("heading", { name: "Plan your week", level: 3 }),
    mode: { kind: "element", target: ".update-month:first-of-type", padding: 24 },
  }]],
  ["collapsible-sidebar", [{
    id: "collapsed",
    persona: "member",
    act: async (page) => { await page.getByRole("button", { name: "Collapse sidebar" }).click(); },
    ready: (page) => page.getByRole("button", { name: "Expand sidebar" }),
  }]],
]);
