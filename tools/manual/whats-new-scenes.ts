import type { Shot } from "./manual.js";

// Each id becomes a filename stem beside the announcement's index.md.
export type AnnouncementShot = Pick<Shot, "id" | "persona" | "device" | "path" | "ready" | "act" | "mode">;

export const announcementScenes: ReadonlyMap<string, AnnouncementShot[]> = new Map([
  ["collapsible-sidebar", [{
    id: "collapsed",
    persona: "member",
    act: async (page) => { await page.getByRole("button", { name: "Collapse sidebar" }).click(); },
    ready: (page) => page.getByRole("button", { name: "Expand sidebar" }),
  }]],
]);
