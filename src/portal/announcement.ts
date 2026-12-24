/**
 * Announcements (2026-12-20, multi-line 2026-12-22): the stored
 * value stays a single string; each non-empty line is one
 * announcement, shown as its own slot in the bubble cycle
 * ahead of the alarms. At most five lines, each at most 100
 * characters. Empty lines are discarded on save and display.
 */
export const ANNOUNCEMENT_MAX_LINES = 5;
export const ANNOUNCEMENT_MAX_LINE_LENGTH = 100;

export function announcementLines(
  value: string | null | undefined,
): string[] {
  if (!value) {
    return [];
  }
  return value
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** Canonical stored form: trimmed non-empty lines joined by
 * newlines, or null when there is no announcement. */
export function normalizeAnnouncement(
  value: string | null | undefined,
): string | null {
  const lines = announcementLines(value);
  return lines.length > 0 ? lines.join("\n") : null;
}
