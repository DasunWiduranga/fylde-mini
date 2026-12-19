/**
 * PART 2 - implement this.
 *
 * Return the UK calendar date ("YYYY-MM-DD") on which an order that our
 * prescriber approved at `approvedAt` will be dispatched by the pharmacy.
 *
 * Rules:
 *  - The pharmacy dispatches Monday to Friday only.
 *  - Orders approved BEFORE 12:00 (midday) UK time on a dispatch day go out
 *    the same day. At 12:00 or later, they go out on the next dispatch day.
 *  - `closures` lists extra closed dates ("YYYY-MM-DD", UK dates), e.g. bank
 *    holidays and Christmas. A closed date is never a dispatch day.
 *  - "UK time" means Europe/London, so remember GMT in winter and BST
 *    (GMT+1) in summer. The server itself runs in UTC.
 *
 * You may not add new npm dependencies for this part.
 */

/** The dispatch cut-off hour in UK time (12 = midday). */
const CUTOFF_HOUR = 12;

/** Safety limit so a bad closures list can never cause an endless loop. */
const MAX_DAYS_TO_SEARCH = 366;

/**
 * Formatter that converts any moment in time into the UK wall-clock time.
 * - Uses the "Europe/London" time zone, built into Node (no extra library).
 * - It handles GMT (winter) and BST (summer) changes for us automatically.
 * - "en-GB" + hourCycle "h23" gives hours as 00-23 (never "24").
 */
const ukFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

/** Get the UK date (year, month, day) and UK hour for a moment in time. */
function ukDateAndHour(moment: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
} {
  // formatToParts gives labelled pieces, e.g. { type: "hour", value: "11" }
  const parts = ukFormatter.formatToParts(moment);
  const get = (type: string): number =>
    Number(parts.find((p) => p.type === type)?.value);

  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
  };
}

/**
 * A plain calendar day, with no time and no time zone.
 * - We store it as a Date at midnight UTC, and ONLY use the UTC methods.
 * - That way, adding a day is always exactly +1 day, even on the
 *   nights when the UK clocks change.
 */
function calendarDay(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

/** Turn a calendar day into "YYYY-MM-DD". */
function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** True if this calendar day is a dispatch day (Mon-Fri and not closed). */
function isDispatchDay(d: Date, closed: Set<string>): boolean {
  const weekday = d.getUTCDay(); // 0 = Sunday, 6 = Saturday
  const isWeekend = weekday === 0 || weekday === 6;
  return !isWeekend && !closed.has(toIsoDate(d));
}

export function nextDispatchDate(
  approvedAt: Date,
  closures: string[] = [],
): string {
  // Step 0: reject a broken date (e.g. new Date("rubbish")).
  if (Number.isNaN(approvedAt.getTime())) {
    throw new Error("approvedAt is not a valid date");
  }

  // Step 1: work out the date and hour in the UK when the order was approved.
  const uk = ukDateAndHour(approvedAt);
  const closed = new Set(closures); // a Set makes the "is it closed?" check fast

  // Step 2: start from the UK approval day.
  let day = calendarDay(uk.year, uk.month, uk.day);

  // Step 3: same-day dispatch only if it's a dispatch day AND before midday.
  //         "Before 12:00" means hour 0-11. 12:00:00 exactly is too late.
  if (isDispatchDay(day, closed) && uk.hour < CUTOFF_HOUR) {
    return toIsoDate(day);
  }

  // Step 4: otherwise, walk forward one day at a time until we find
  //         the next open weekday.
  for (let i = 0; i < MAX_DAYS_TO_SEARCH; i++) {
    day = new Date(day.getTime());
    day.setUTCDate(day.getUTCDate() + 1); // move to the next calendar day
    if (isDispatchDay(day, closed)) {
      return toIsoDate(day);
    }
  }

  // Only reached if every day for a year is closed - that's bad data.
  throw new Error("No dispatch day found within a year - check closures");
}
