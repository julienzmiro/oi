// How long ago a date was, in the largest whole unit: "2 min ago",
// "3 days ago". Empty for a date that cannot be read.
const units: [number, string, string][] = [
  [365 * 24 * 3600, "year", "years"],
  [30 * 24 * 3600, "month", "months"],
  [7 * 24 * 3600, "week", "weeks"],
  [24 * 3600, "day", "days"],
  [3600, "hour", "hours"],
  [60, "min", "min"],
];
export function ago(created: string, now = Date.now()) {
  const then = new Date(created).getTime();
  if (Number.isNaN(then)) return "";
  const seconds = (now - then) / 1000;
  for (const [length, one, many] of units) {
    const count = Math.floor(seconds / length);
    if (count >= 1) return count + " " + (count === 1 ? one : many) + " ago";
  }
  // Under a minute, or a clock that has since been set back.
  return "Just now";
}
