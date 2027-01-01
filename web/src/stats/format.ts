/** Numbers, times and sizes as the owner reads them. */
export interface Formats {
  whole: (value: number) => string;
  decimal: (value: number) => string;
  /** 1 200 000 → 1,2 M. */
  short: (value: number) => string;
  share: (value: number) => string;
  seconds: (value: number) => string;
  ms: (value: number) => string;
  bytes: (value: number) => string;
  megabytes: (value: number) => string;
  clock: (at: number) => string;
  day: (at: number) => string;
  dayShort: (at: number) => string;
  month: (at: number) => string;
  moment: (at: number) => string;
  /** 3 j 4 h. */
  long: (ms: number) => string;
}

export function formats(lang: string): Formats {
  const fr = lang === "fr";
  const whole = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 });
  const decimal = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
  const short = new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 });
  const date = (options: Intl.DateTimeFormatOptions) => {
    const format = new Intl.DateTimeFormat(lang, options);
    return (at: number) => format.format(at);
  };
  const clock = date({ hour: "2-digit", minute: "2-digit" });
  const day = date({ weekday: "short", day: "numeric", month: "short" });
  const monthly = date({ month: "short" });
  const yearly = date({ month: "short", year: "numeric" });
  const units = fr ? ["o", "Ko", "Mo", "Go", "To"] : ["B", "KB", "MB", "GB", "TB"];
  const bytes = (value: number) => {
    let left = value;
    let unit = 0;
    while (left >= 1000 && unit < units.length - 1) {
      left /= 1024;
      unit += 1;
    }
    return `${(unit > 2 || left < 10 ? decimal : whole).format(left)} ${units[unit]}`;
  };
  return {
    whole: (value) => whole.format(value),
    decimal: (value) => decimal.format(value),
    short: (value) => (Math.abs(value) < 10_000 ? whole.format(value) : short.format(value)),
    share: (value) => `${(Math.abs(value) < 0.1 && value !== 0 ? decimal : whole).format(value * 100)} %`,
    seconds: (value) => {
      const all = Math.round(value);
      if (all < 60) return `${all} s`;
      const minutes = Math.floor(all / 60);
      if (minutes < 60) return all % 60 ? `${minutes} min ${String(all % 60).padStart(2, "0")}` : `${minutes} min`;
      return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
    },
    ms: (value) => (value < 1000 ? `${whole.format(value)} ms` : `${decimal.format(value / 1000)} s`),
    bytes,
    megabytes: (value) => bytes(value * 1024 * 1024),
    clock,
    day,
    dayShort: date({ day: "numeric", month: "short" }),
    // The year once, at its start: « sept. 26 » would read as a day.
    month: (at) => (new Date(at).getMonth() === 0 ? yearly : monthly)(at),
    moment: (at) => `${day(at)}, ${clock(at)}`,
    long: (ms) => {
      const minutes = Math.max(0, Math.floor(ms / 60_000));
      if (minutes < 1) return `${Math.max(0, Math.round(ms / 1000))} s`;
      if (minutes < 60) return `${minutes} min`;
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return `${hours} h ${String(minutes % 60).padStart(2, "0")}`;
      return `${Math.floor(hours / 24)} ${fr ? "j" : "d"} ${hours % 24} h`;
    },
  };
}
