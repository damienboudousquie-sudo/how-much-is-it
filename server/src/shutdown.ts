/**
 * What must reach the disk before the process ends (each deploy restarts it): sessions,
 * stats, map types, star ratings, the players collected for Maps for you.
 */

const jobs: (() => Promise<unknown> | unknown)[] = [];
/** Docker kills the container 10 s after SIGTERM. */
const LIMIT_MS = 8000;

export function onShutdown(job: () => Promise<unknown> | unknown): void {
  jobs.push(job);
}

let ending = false;

function end(): void {
  if (ending) return;
  ending = true;
  const all = Promise.allSettled(jobs.map(async (job) => job()));
  const limit = new Promise((resolve) => setTimeout(resolve, LIMIT_MS));
  void Promise.race([all, limit]).finally(() => process.exit(0));
}

export function handleShutdown(): void {
  process.once("SIGTERM", end);
  process.once("SIGINT", end);
}
