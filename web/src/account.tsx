import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ppGain, usualAccuracy, type MapMark, type MeResponse, type PinInfo, type TopPlay, type UserProfile } from "@osu-pp/shared";
import { readJson, writeJson } from "./storage";

/**
 * The signed-in osu! player (if any), their map marks and top plays.
 * Marks live in the browser when signed out, and on the server when signed in (the
 * browser's marks are sent up once at sign-in, so nothing is lost).
 */

const LOCAL_MARKS = "osu-pp-lookup:marks";
const LOCAL_PINS = "osu-pp-lookup:pins";

/** A map as shown on a card, without the pin date. */
export type PinSource = Omit<PinInfo, "at">;

interface AccountState {
  ready: boolean;
  /** Why the last sign-in failed, shown once. */
  loginError: string | null;
  dismissLoginError(): void;
  loginAvailable: boolean;
  profile: UserProfile | null;
  /** The site owner: sees the feedback page. */
  admin: boolean;
  marks: Record<string, MapMark>;
  /** What each marked map looks like, for the pinned maps page. */
  pins: Record<string, PinInfo>;
  top: TopPlay[];
  /** beatmap id -> the player's best play on it */
  topById: Map<number, TopPlay>;
  markOf(beatmapId: number): MapMark | null;
  setMark(beatmapId: number, mark: MapMark | null, map?: PinSource): void;
  gainFor(beatmapId: number, pp: number): number;
  /** The accuracy the player usually gets. Null when signed out or without enough plays. */
  usual: number | null;
  /** The player let the site read their osu! friends. */
  friends: boolean;
  logout(): void;
  /** Deletes the account and everything kept with it. False when it did not work. */
  deleteAll(): Promise<boolean>;
}

const NO_PLAYS: TopPlay[] = [];

const AccountContext = createContext<AccountState | null>(null);

/** A mark the server has just kept, told to the other tabs of the site. */
type Shared = { player: number | undefined; id: string; mark: MapMark | null; pin: PinInfo | undefined };

type Saved = { marks: Record<string, MapMark>; pins: Record<string, PinInfo> };

async function putMarks(marks: Record<string, MapMark | null>, pins: Record<string, PinInfo> = {}, keepalive = false): Promise<Saved | null> {
  try {
    const response = await fetch("/api/me/marks", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      keepalive,
      body: JSON.stringify({ marks, pins }),
    });
    if (!response.ok) return null;
    return (await response.json()) as Saved;
  } catch {
    return null;
  }
}

export function AccountProvider(props: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [localMarks, setLocalMarks] = useState<Record<string, MapMark>>(() => readJson(LOCAL_MARKS, {}));
  const [localPins, setLocalPins] = useState<Record<string, PinInfo>>(() => readJson(LOCAL_PINS, {}));
  const merged = useRef(false);
  const latest = useRef(me);
  latest.current = me;
  /** Changes on their way, by map: how many clicks, and what the server knew before them. */
  const waiting = useRef(new Map<string, { turn: number; mark: MapMark | null; pin?: PinInfo }>());
  /** One change at a time, so that two quick clicks on a map arrive in their order. */
  const sending = useRef(Promise.resolve());
  const [loginError, setLoginError] = useState<string | null>(() => {
    const match = /(?:^|;\s*)hmi_login_error=([^;]*)/.exec(document.cookie);
    if (!match) return null;
    document.cookie = "hmi_login_error=; Path=/; Max-Age=0";
    try {
      return decodeURIComponent(match[1] ?? "");
    } catch {
      return match[1] ?? null;
    }
  });

  useEffect(() => {
    let alive = true;
    void fetch("/api/me", { credentials: "same-origin" })
      .then((response) => (response.ok ? (response.json() as Promise<MeResponse>) : null))
      .catch(() => null)
      .then(async (answer) => {
        if (!alive) return;
        if (answer?.signedIn && !merged.current) {
          merged.current = true;
          // Marks made before signing in join the account once.
          const pending = readJson<Record<string, MapMark>>(LOCAL_MARKS, {});
          const known = answer.marks;
          const fresh = Object.fromEntries(Object.entries(pending).filter(([id]) => !(id in known)));
          if (Object.keys(fresh).length > 0) {
            const saved = await putMarks(fresh, readJson<Record<string, PinInfo>>(LOCAL_PINS, {}));
            if (saved) {
              answer = { ...answer, marks: saved.marks, pins: saved.pins };
              writeJson(LOCAL_MARKS, {});
              writeJson(LOCAL_PINS, {});
              setLocalMarks({});
              setLocalPins({});
            }
          }
        }
        if (alive) setMe(answer ? { ...answer, pins: answer.pins ?? {} } : { signedIn: false, loginAvailable: false, profile: null, marks: {}, pins: {}, top: [] });
      });
    return () => {
      alive = false;
    };
  }, []);

  /** Shows a map as the server has it. */
  const settle = useCallback((id: string, mark: MapMark | null, pin: PinInfo | undefined) => {
    setMe((current) => {
      if (!current) return current;
      const [nextMarks, nextPins] = [{ ...current.marks }, { ...current.pins }];
      delete nextMarks[id];
      delete nextPins[id];
      if (mark) nextMarks[id] = mark;
      if (pin) nextPins[id] = pin;
      return { ...current, marks: nextMarks, pins: nextPins };
    });
  }, []);

  // Marks made in another tab: signed in, then in this browser only.
  const tabs = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("osu-pp-lookup:marks");
    channel.onmessage = ({ data }: MessageEvent<Shared>) => {
      if (data.player === latest.current?.profile?.id && !waiting.current.has(data.id)) settle(data.id, data.mark, data.pin);
    };
    tabs.current = channel;
    return () => {
      tabs.current = null;
      channel.close();
    };
  }, [settle]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === LOCAL_MARKS) setLocalMarks(readJson(LOCAL_MARKS, {}));
      if (event.key === LOCAL_PINS) setLocalPins(readJson(LOCAL_PINS, {}));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const signedIn = Boolean(me?.signedIn);
  const marks = signedIn ? (me?.marks ?? {}) : localMarks;
  const pins = signedIn ? (me?.pins ?? {}) : localPins;
  const top = me?.top ?? NO_PLAYS;
  const topById = useMemo(() => {
    const map = new Map<number, TopPlay>();
    for (const play of top) {
      const known = map.get(play.beatmapId);
      if (!known || known.pp < play.pp) map.set(play.beatmapId, play);
    }
    return map;
  }, [top]);

  const usual = useMemo(() => usualAccuracy(top), [top]);

  const setMark = useCallback(
    (beatmapId: number, mark: MapMark | null, map?: PinSource) => {
      const id = String(beatmapId);
      const applyMarks = (current: Record<string, MapMark>) => {
        const next = { ...current };
        if (mark) next[id] = mark;
        else delete next[id];
        return next;
      };
      const applyPins = (current: Record<string, PinInfo>) => {
        const next = { ...current };
        if (!mark) delete next[id];
        else if (map) next[id] = { ...map, at: current[id]?.at ?? Date.now() };
        return next;
      };
      if (signedIn) {
        // The server keeps the first pin date, so "now" is fine here.
        const sent: Record<string, PinInfo> = mark && map ? { [id]: { ...map, at: Date.now() } } : {};
        setMe((current) => (current ? { ...current, marks: applyMarks(current.marks), pins: applyPins(current.pins ?? {}) } : current));
        const known = waiting.current.get(id) ?? { turn: 0, mark: latest.current?.marks[id] ?? null, pin: latest.current?.pins?.[id] };
        const turn = known.turn + 1;
        waiting.current.set(id, { ...known, turn });
        const newest = () => waiting.current.get(id)?.turn === turn;
        sending.current = sending.current.then(async () => {
          if (!newest()) return;
          let saved = await putMarks({ [id]: mark }, sent, true);
          if (!saved && newest()) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            if (newest()) saved = await putMarks({ [id]: mark }, sent, true);
          }
          const now = waiting.current.get(id)!;
          if (saved) waiting.current.set(id, { ...now, mark: saved.marks[id] ?? null, pin: saved.pins[id] });
          if (!newest()) return;
          const { mark: kept, pin } = waiting.current.get(id)!;
          waiting.current.delete(id);
          // Not saved: the map goes back to what it was, rather than losing the mark at the next visit.
          settle(id, kept, pin);
          tabs.current?.postMessage({ player: latest.current?.profile?.id, id, mark: kept, pin } satisfies Shared);
        });
      } else {
        setLocalMarks((current) => {
          // As another tab may have left them.
          const next = applyMarks(readJson(LOCAL_MARKS, current));
          writeJson(LOCAL_MARKS, next);
          return next;
        });
        setLocalPins((current) => {
          const next = applyPins(readJson(LOCAL_PINS, current));
          writeJson(LOCAL_PINS, next);
          return next;
        });
      }
    },
    [signedIn, settle],
  );

  const logout = useCallback(() => {
    void fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).finally(() => {
      setMe((current) => (current ? { ...current, signedIn: false, profile: null, marks: {}, pins: {}, top: [] } : current));
    });
  }, []);

  const deleteAll = useCallback(async () => {
    try {
      const response = await fetch("/api/me", { method: "DELETE", credentials: "same-origin" });
      if (!response.ok) return false;
    } catch {
      return false;
    }
    setMe((current) => (current ? { ...current, signedIn: false, profile: null, marks: {}, pins: {}, top: [], admin: false } : current));
    return true;
  }, []);

  const value = useMemo<AccountState>(
    () => ({
      ready: me != null,
      loginError,
      dismissLoginError: () => setLoginError(null),
      loginAvailable: Boolean(me?.loginAvailable),
      profile: signedIn ? (me?.profile ?? null) : null,
      admin: signedIn && Boolean(me?.admin),
      marks,
      pins,
      top,
      topById,
      markOf: (beatmapId) => marks[String(beatmapId)] ?? null,
      setMark,
      gainFor: (beatmapId, pp) => ppGain(top, beatmapId, pp),
      usual,
      friends: signedIn && Boolean(me?.friends),
      logout,
      deleteAll,
    }),
    [me, signedIn, marks, pins, top, topById, usual, setMark, logout, deleteAll, loginError],
  );

  return <AccountContext.Provider value={value}>{props.children}</AccountContext.Provider>;
}

export function useAccount(): AccountState {
  const value = useContext(AccountContext);
  if (!value) throw new Error("useAccount needs AccountProvider");
  return value;
}
