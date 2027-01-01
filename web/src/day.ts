/** Date of the newest entry of Changelog.tsx, shown in the "?" card (the page itself loads on demand). */
export const LAST_UPDATE = "2027-01-01";

export function formatDay(date: string, lang: string, year = true): string {
  try {
    return new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", ...(year ? { year: "numeric" as const } : {}), timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  } catch {
    return date;
  }
}
