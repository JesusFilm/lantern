import { teamCalendarDay } from "./team-points.js";

export function formatFocusDate(value: string, month: "short" | "long" = "short") {
  return new Date(value + "T12:00:00").toLocaleDateString("en-NZ", {
    day: "numeric",
    month,
    year: "numeric",
  });
}

// Today's date in the browser's own time zone, as YYYY-MM-DD.
export function localToday(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return now.getFullYear() + "-" + month + "-" + String(now.getDate()).padStart(2, "0");
}

// Shared examples roll over on the team calendar so browser and MCP agree
// even when their local clocks are on opposite sides of a month boundary.
export function exampleGoalDates(now = new Date()) {
  const today = new Date(teamCalendarDay(now) + "T12:00:00Z");
  return [2, 4].map((monthsAhead) => {
    const lastDay = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + monthsAhead + 1, 0));
    return formatFocusDate(lastDay.toISOString().slice(0, 10), "long");
  });
}
