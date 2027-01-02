/**
 * How many questions another site is asked at once. When it says it is busy, it gets half as
 * many, and none at all for the time it asks. When it answers well, one more, little by little.
 * What someone is waiting for goes before what is loaded ahead of time.
 */

/** Who asks. Both can change while the question waits its turn. */
export interface Asker {
  /** Someone is waiting for the answer. */
  wanted: boolean;
  /** The answer is no longer of use. */
  over: boolean;
}

export interface Turn {
  ok: () => void;
  /** Busy, or no answer. `waitMs`: how long the site asks to be left alone, when it says so. */
  busy: (waitMs: number | null) => void;
  /** Answered, but this says nothing about how busy the site is. */
  end: () => void;
}

interface Waiting {
  asker: Asker;
  go: (turn: Turn | null) => void;
}

/** Questions nobody waits for, at once. */
const AHEAD = 2;
/** Nobody is kept waiting for a site that asks for more rest than this. */
const PATIENCE_MS = 20_000;
const LONGEST_MS = 10 * 60_000;

export class Pace {
  /** Refusals since the last good answer. */
  refusals = 0;
  private active = 0;
  private ahead = 0;
  private good = 0;
  private cuts = 0;
  private cutAt = 0;
  private restUntil = 0;
  private timer: NodeJS.Timeout | null = null;
  private waiting: Waiting[] = [];

  constructor(
    private readonly most: number,
    private lanes = Math.ceil(most / 2),
  ) {}

  state() {
    return { active: this.active, waiting: this.waiting.length, atOnce: this.lanes, restMs: Math.max(0, this.restUntil - Date.now()) };
  }

  /** Waits for a turn. Null when there is no point any more: given up, or the site needs a long rest. */
  turn(asker: Asker): Promise<Turn | null> {
    return new Promise((go) => {
      this.waiting.push({ asker, go });
      this.wake();
    });
  }

  /** To be called after a change in an asker. */
  wake(): void {
    const rest = this.restUntil - Date.now();
    const left: Waiting[] = [];
    for (const item of this.waiting) {
      if (item.asker.over || (item.asker.wanted && rest > PATIENCE_MS)) item.go(null);
      else left.push(item);
    }
    this.waiting = left;
    if (rest > 0) {
      this.timer ??= setTimeout(() => {
        this.timer = null;
        this.wake();
      }, rest);
      return;
    }
    while (this.active < this.lanes && this.waiting.length) {
      const first = this.waiting.findIndex((item) => item.asker.wanted);
      const ahead = first < 0;
      if (ahead && this.ahead >= Math.max(1, Math.min(AHEAD, this.lanes >> 1))) return;
      const [item] = this.waiting.splice(Math.max(0, first), 1);
      item!.go(this.start(ahead));
    }
  }

  private start(ahead: boolean): Turn {
    const at = Date.now();
    this.active += 1;
    if (ahead) this.ahead += 1;
    const end = () => {
      this.active -= 1;
      if (ahead) this.ahead -= 1;
      this.wake();
    };
    return {
      end,
      ok: () => {
        this.refusals = 0;
        this.cuts = 0;
        this.good += 1;
        if (this.good >= 2 * this.lanes) {
          this.good = 0;
          this.lanes = Math.min(this.most, this.lanes + 1);
        }
        end();
      },
      busy: (waitMs) => {
        this.refusals += 1;
        this.good = 0;
        // Questions sent together are refused together: that counts once.
        if (at > this.cutAt) {
          this.cuts += 1;
          this.cutAt = Date.now();
          this.lanes = Math.max(1, this.lanes >> 1);
        }
        const rest = waitMs ?? Math.min(30_000, 1000 * 2 ** this.cuts);
        this.restUntil = Math.max(this.restUntil, Date.now() + Math.min(rest, LONGEST_MS));
        end();
      },
    };
  }
}
