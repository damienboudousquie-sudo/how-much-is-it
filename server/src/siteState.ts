import type { MonitorState } from "@osu-pp/shared";
import { accountCounts } from "./account";
import { listFeedback } from "./feedback";
import { neighbourStats } from "./neighbors";
import { mirrorHealth } from "./osuApi";
import { scanStatus } from "./scan";

/** What the site holds and how its background work is going, for the owner's page. */
export async function siteState(): Promise<MonitorState> {
  const scan = scanStatus();
  const [accounts, feedback] = await Promise.all([accountCounts(), listFeedback()]);
  return {
    maps: { catalogue: scan.catalogue, known: scan.known, toRead: scan.toReadAgain, perSecond: scan.perSecond, finishedAt: scan.finishedAt },
    sources: scan.downloads.sources.map((source) => ({ name: source.source, ok: source.ok, limited: source.limited, failed: source.failed, averageMs: source.averageMs, resting: source.resting })),
    mirrors: mirrorHealth().map((mirror) => ({ name: new URL(mirror.base).host, ok: mirror.okCount, failed: mirror.failCount, ms: mirror.ms, down: mirror.down })),
    players: neighbourStats(),
    accounts,
    feedback: { open: feedback.filter((item) => !item.done).length, total: feedback.length },
  };
}
