import { useMemo, useState } from "react";
import type { DiscoverHit, MapMark, PinInfo } from "@osu-pp/shared";
import { useAccount } from "./account";
import { MapCard } from "./Finder";
import { WorthBar } from "./Worth";
import { CollectionDialog } from "./Collection";
import { useI18n } from "./i18n";
import { More, PAGE } from "./More";

type Filter = "all" | MapMark;

/** What the card of a pinned map shows. Marks from before the pins kept no name. */
function hitOf(id: number, pin: PinInfo | undefined): DiscoverHit {
  if (pin) return { ...pin, status: "ranked", farm: 0, estimated: false };
  return {
    beatmapId: id,
    beatmapsetId: null,
    mode: "osu",
    title: `#${id}`,
    artist: "",
    version: "",
    creator: "",
    status: "ranked",
    cover: null,
    stars: 0,
    pp: 0,
    lengthSeconds: null,
    bpm: null,
    ar: null,
    mods: [],
    style: null,
    tags: [],
    farm: 0,
    estimated: false,
  };
}

/** Every pinned map, newest first, filtered by mark. */
export function PinnedMaps(props: { onOpen(hit: DiscoverHit): void }) {
  const { t } = useI18n();
  const account = useAccount();
  const [filter, setFilter] = useState<Filter>("all");
  const [count, setCount] = useState(PAGE);

  const list = useMemo(() => {
    const entries = Object.entries(account.marks).map(([id, mark]) => {
      const pin: PinInfo | undefined = account.pins[id];
      return { id: Number(id), mark, hit: hitOf(Number(id), pin), at: pin?.at ?? 0 };
    });
    return entries.sort((a, b) => b.at - a.at);
  }, [account.marks, account.pins]);

  const counts = { all: list.length, farm: list.filter((item) => item.mark === "farm").length, done: list.filter((item) => item.mark === "done").length, no: list.filter((item) => item.mark === "no").length };
  // Maps waved away are kept apart: they are only listed in their own tab.
  counts.all -= counts.no;
  const shown = list.filter((item) => (filter === "all" ? item.mark !== "no" : item.mark === filter));
  const [exporting, setExporting] = useState(false);

  return (
    <section className="finder pinned">
      <div className="panel pinned-head">
        <h2>{t.pinnedMaps}</h2>
        <div className="tabs" role="tablist" aria-label={t.pinnedMaps}>
          {(["all", "farm", "done", ...(counts.no > 0 || filter === "no" ? (["no"] as const) : [])] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              className={`tab pin-tab is-${key}${filter === key ? " on" : ""}`}
              onClick={() => {
                setCount(PAGE);
                setFilter(key);
              }}
            >
              {key === "all" ? t.pinnedAll : key === "farm" ? t.markFarm : key === "done" ? t.markDone : t.markNo}
              <span className="count">{counts[key]}</span>
            </button>
          ))}
        </div>
        {shown.length > 0 && (
          <button type="button" className="button ghost small export-button" onClick={() => setExporting(true)}>
            {t.collectionButton}
          </button>
        )}
        {exporting && <CollectionDialog ids={shown.map((item) => item.id)} name={`how much is it: ${filter === "all" ? t.pinnedMaps : filter === "farm" ? t.markFarm : filter === "done" ? t.markDone : t.markNo}`} onClose={() => setExporting(false)} />}
      </div>
      {shown.length > 0 && <WorthBar />}
      {shown.length === 0 ? (
        <p className="empty">{t.pinnedEmpty}</p>
      ) : (
        <>
          <div className="map-list">
            {shown.slice(0, count).map((item, index) => (
              <MapCard key={item.id} hit={item.hit} rank={index + 1} showRank={false} hideFarm onOpen={props.onOpen} />
            ))}
          </div>
          <More shown={count} total={shown.length} onMore={() => setCount(count + PAGE)} maps={shown.map((item) => item.hit)} />
        </>
      )}
    </section>
  );
}
