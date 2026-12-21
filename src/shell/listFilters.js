// Filters an application list shares: the date a file was submitted. Kept apart from the drawing so the range is worked out the same
// way wherever it is used, and a test can run it.

/** The presets of the submission-date filter. A custom range is two dates the person types. */
export const RANGE_PRESETS = {
  any: { label: "Any submission date", days: null },
  "7": { label: "Submitted last 7 days", days: 7 },
  "30": { label: "Submitted last 30 days", days: 30 },
  "90": { label: "Submitted last 90 days", days: 90 },
  custom: { label: "Custom date range", days: null },
};

/** The order the presets are offered in. (Object.keys would put the numbers first and "any" in the middle.) */
export const RANGE_ORDER = ["any", "7", "30", "90", "custom"];

/**
 * The range a preset means, as plain from/to dates ("" is open on that side).
 * custom: { from, to } for the "custom" preset. dateOf: turns a Date into the YYYY-MM-DD the files carry (the Philippine date).
 */
export function rangeOf(key, custom = {}, { now = Date.now(), dateOf = (d) => d.toISOString().slice(0, 10) } = {}) {
  if (key === "custom") return { from: custom.from || "", to: custom.to || "" };
  const days = RANGE_PRESETS[key]?.days;
  if (!days) return { from: "", to: "" };
  return { from: dateOf(new Date(now - days * 86400000)), to: "" };
}

/** Whether a submission date falls in the range. With no range every file does; with one, a file with no date does not. */
export function inRange(date, range = {}) {
  if (!range.from && !range.to) return true;
  if (!date) return false;
  return !(range.from && date < range.from) && !(range.to && date > range.to);
}
