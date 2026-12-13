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

// Guide example goal dates: the last days of the months two and four months
// after this one, so the examples always model a future date with a year.
export function exampleGoalDates(now = new Date()) {
  return [2, 4].map((monthsAhead) => {
    const lastDay = new Date(now.getFullYear(), now.getMonth() + monthsAhead + 1, 0);
    return formatFocusDate(localToday(lastDay), "long");
  });
}
