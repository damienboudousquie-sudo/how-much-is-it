import {
  FINDER_MODS,
  MAP_STYLES,
  MAX_SORT_RULES,
  RANGE_KEYS,
  SORT_KEYS,
  emptyFilters,
  type ConcreteStyle,
  type FinderMod,
  type ModChoice,
  type RangeKey,
  type SortRule,
} from "@osu-pp/shared";

/**
 * A search as an address: /maps/osu?pp=400-500&type=stream&mods=HDDT&sort=farm. Short names,
 * and only what differs from an empty search, so that the link stays readable.
 */

export interface SharedSearch {
  ppMin: string;
  ppMax: string;
  query: string;
  styles: ConcreteStyle[];
  sort: SortRule[];
  ranges: Record<RangeKey, { min: string; max: string }>;
  filters: Record<FinderMod, ModChoice>;
}

const number = (text: string) => text.trim().replace(",", ".");

export function toQuery(search: SharedSearch): string {
  const params = new URLSearchParams();
  params.set("pp", `${number(search.ppMin)}-${number(search.ppMax)}`);
  if (search.query.trim()) params.set("q", search.query.trim());
  if (search.styles.length) params.set("type", search.styles.join("."));
  const on = FINDER_MODS.filter((mod) => search.filters[mod] === "on");
  const any = FINDER_MODS.filter((mod) => search.filters[mod] === "any");
  if (on.length) params.set("mods", on.join(""));
  if (any.length) params.set("any", any.join(""));
  for (const key of RANGE_KEYS) {
    const { min, max } = search.ranges[key];
    if (min.trim() || max.trim()) params.set(key, `${number(min)}-${number(max)}`);
  }
  const sort = search.sort.map((rule) => (rule.dir === "asc" ? `${rule.key}-up` : rule.key)).join(".");
  if (sort && sort !== "farm") params.set("sort", sort);
  return params.toString();
}

const pairs = (text: string | null) => (text ?? "").toUpperCase().match(/.{2}/g) ?? [];

/** Reads a shared search. Null when the address carries none; anything unknown is ignored. */
export function fromQuery(search: string): SharedSearch | null {
  const params = new URLSearchParams(search);
  const pp = /^(\d{1,4}(?:\.\d+)?)-(\d{1,4}(?:\.\d+)?)$/.exec(params.get("pp") ?? "");
  if (!pp) return null;
  const filters = emptyFilters();
  for (const mod of pairs(params.get("any"))) if ((FINDER_MODS as readonly string[]).includes(mod)) filters[mod as FinderMod] = "any";
  for (const mod of pairs(params.get("mods"))) if ((FINDER_MODS as readonly string[]).includes(mod)) filters[mod as FinderMod] = "on";
  const styles = (params.get("type") ?? "")
    .split(".")
    .filter((style): style is ConcreteStyle => style !== "any" && style !== "speed" && (MAP_STYLES as readonly string[]).includes(style));
  const ranges = Object.fromEntries(
    RANGE_KEYS.map((key) => {
      const match = /^([\d.:]{0,8})-([\d.:]{0,8})$/.exec(params.get(key) ?? "");
      return [key, { min: match?.[1] ?? "", max: match?.[2] ?? "" }];
    }),
  ) as SharedSearch["ranges"];
  const sort = (params.get("sort") ?? "farm")
    .split(".")
    .map((item): SortRule => ({ key: item.replace(/-up$/, "") as SortRule["key"], dir: item.endsWith("-up") ? "asc" : "desc" }))
    .filter((rule, index, all) => SORT_KEYS.includes(rule.key) && all.findIndex((other) => other.key === rule.key) === index)
    .slice(0, MAX_SORT_RULES);
  return {
    ppMin: pp[1]!,
    ppMax: pp[2]!,
    query: (params.get("q") ?? "").slice(0, 80),
    styles: [...new Set(styles)],
    sort: sort.length ? sort : [{ key: "farm", dir: "desc" }],
    ranges,
    filters,
  };
}
