export function formatFocusDate(value: string, month: "short" | "long" = "short") {
  return new Date(value + "T12:00:00").toLocaleDateString("en-NZ", {
    day: "numeric",
    month,
    year: "numeric",
  });
}
