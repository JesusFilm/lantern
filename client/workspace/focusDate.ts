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
