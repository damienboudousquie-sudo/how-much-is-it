import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MouseEvent } from "react";
import type { DiscoverHit, RandomPick } from "@osu-pp/shared";
import { drawNext, hasAfter, hasBefore, newDeck, ready, walk } from "../src/deck";

const hit = { beatmapId: 12, beatmapsetId: 7, title: "T", artist: "A", version: "V", creator: "C", cover: null, stars: 6, pp: 300, mods: ["HD"] } as unknown as DiscoverHit;
const pick = (beatmapId: number) => ({ hit: { ...hit, beatmapId } }) as RandomPick;

describe("the maps of the Random tab", () => {
  const shown = (deck: ReturnType<typeof newDeck>) => deck.picks[deck.at]?.hit.beatmapId;

  it("go back and forward among the maps already drawn only", () => {
    const deck = newDeck(1);
    deck.picks.push(...[1, 2, 3, 4, 5].map(pick));
    expect([hasBefore(deck), hasAfter(deck)]).toEqual([false, false]);
    drawNext(deck);
    expect([hasBefore(deck), hasAfter(deck)]).toEqual([false, false]);
    drawNext(deck);
    drawNext(deck);
    expect([shown(deck), hasBefore(deck), hasAfter(deck)]).toEqual([3, true, false]);
    // The ones ready behind are not given away.
    walk(deck, 1);
    expect(shown(deck)).toBe(3);
    walk(deck, -1);
    walk(deck, -1);
    walk(deck, -1);
    expect([shown(deck), hasBefore(deck), hasAfter(deck)]).toEqual([1, false, true]);
    walk(deck, 1);
    expect(shown(deck)).toBe(2);
  });

  it("draws a map never seen, even after going back", () => {
    const deck = newDeck(1);
    deck.picks.push(...[1, 2, 3].map(pick));
    drawNext(deck);
    drawNext(deck);
    walk(deck, -1);
    expect(ready(deck)).toBe(1);
    expect(drawNext(deck)).toBe(true);
    expect([shown(deck), ready(deck), drawNext(deck)]).toEqual([3, 0, false]);
    walk(deck, -1);
    expect(shown(deck)).toBe(2);
  });
});

describe("a map in a list", () => {
  let saved: Record<string, string>;
  let opened: string[];
  let allowed = true;
  beforeEach(() => {
    vi.resetModules();
    saved = {};
    opened = [];
    allowed = true;
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved[key] ?? null, setItem: (key: string, value: string) => void (saved[key] = value) });
    vi.stubGlobal("window", { open: (url: string) => (opened.push(url), allowed ? { opener: 1 } : null) });
  });
  afterEach(() => void vi.unstubAllGlobals());
  const press = (more: object = {}, pointerType = "mouse") => ({ button: 2, nativeEvent: { pointerType }, preventDefault: vi.fn(), ...more }) as unknown as MouseEvent & { preventDefault: ReturnType<typeof vi.fn> };

  it("opens in a new tab with the right button, its mods and what the list knows with it", async () => {
    const { mapLink } = await import("../src/mapLink");
    const event = press();
    mapLink({ id: 12, setId: 7, mods: ["HD"] }, hit).onContextMenu(event);
    expect(opened).toEqual(["/b/12?mods=HD"]);
    expect(event.preventDefault).toHaveBeenCalled();
    // The new tab only has what was saved.
    vi.resetModules();
    const other = await import("../src/mapLink");
    expect(other.readOpening(12)).toMatchObject({ id: 12, setId: 7, preview: { title: "T", mods: ["HD"] } });
    expect(other.readOpening(13)).toBeNull();
  });

  it("leaves the browser's menu to a long press, the menu key and Shift, or when no tab can open", async () => {
    const { mapLink } = await import("../src/mapLink");
    const link = mapLink({ id: 12 });
    for (const event of [press({}, "touch"), press({ button: 0 }), press({ shiftKey: true })]) {
      link.onContextMenu(event);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(opened).toEqual([]);
    allowed = false;
    const refused = press();
    link.onContextMenu(refused);
    expect(refused.preventDefault).not.toHaveBeenCalled();
  });

  it("is known without the browser's storage, in the same tab", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    const { mapLink, readOpening } = await import("../src/mapLink");
    mapLink({ id: 12, mods: ["HD"] }, hit).onClick();
    expect(readOpening(12)?.preview?.title).toBe("T");
  });
});
