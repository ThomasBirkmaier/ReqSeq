// Dates as the pages show them.

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

const DATE_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const shown = (format: Intl.DateTimeFormat, iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : format.format(d);
};

/** "4 Dec 2026": the day of a date as ReqSeq gives it, in the browser's time zone; the text itself if no date. */
export const dateText = (iso: string): string => shown(DATE, iso);

/** "4 Dec 2026, 09:05": the same with the time, for a moment. */
export const dateTimeText = (iso: string): string => shown(DATE_TIME, iso);
