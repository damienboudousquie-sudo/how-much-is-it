import type { RandomPick } from "@osu-pp/shared";

/** The maps of the Random tab: the ones drawn so far, then a few ready behind them. */
export interface Deck {
  player: number;
  picks: RandomPick[];
  /** The map on screen. -1: none yet. */
  at: number;
  /** The last one drawn: the maps after it have not been shown. */
  last: number;
}

export const newDeck = (player: number): Deck => ({ player, picks: [], at: -1, last: -1 });

/** How many maps are ready and not shown yet. */
export const ready = (deck: Deck): number => deck.picks.length - 1 - deck.last;

/** Shows a map never seen, wherever the visitor had gone back to. False when none is ready. */
export function drawNext(deck: Deck): boolean {
  if (ready(deck) <= 0) return false;
  deck.at = deck.last += 1;
  return true;
}

export const hasBefore = (deck: Deck): boolean => deck.at > 0;
export const hasAfter = (deck: Deck): boolean => deck.at < deck.last;

/** One map back or forward among the ones already drawn. */
export function walk(deck: Deck, step: -1 | 1): void {
  if (step < 0 ? hasBefore(deck) : hasAfter(deck)) deck.at += step;
}
