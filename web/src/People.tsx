import { useState, type ReactNode } from "react";
import type { Friend, FriendPlay } from "@osu-pp/shared";
import { useI18n } from "./i18n";
import { missText, shortAccuracy } from "./Worth";

/** A player's picture, or the first letter of their name while there is none. */
export function Avatar(props: { name: string; url: string | null; size: number; online?: boolean }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  return (
    <span className="avatar" style={{ width: props.size, height: props.size, fontSize: props.size * 0.44 }} title={props.online ? t.online : undefined}>
      {props.url && !failed ? <img src={props.url} alt="" width={props.size} height={props.size} loading="lazy" decoding="async" onError={() => setFailed(true)} /> : <span aria-hidden="true">{props.name[0]?.toUpperCase()}</span>}
      {props.online && <i className="avatar-on" aria-hidden="true" />}
    </span>
  );
}

/** Two heads in pink: you follow each other. One in grey: they do not follow you back. */
export function Relation(props: { friend: Friend }) {
  const { t } = useI18n();
  const label = props.friend.mutual ? t.followsBack : t.followsNot;
  return (
    <svg className={props.friend.mutual ? "relation is-mutual" : "relation"} viewBox="0 0 22 16" width="17" height="12" role="img" aria-label={label}>
      <title>{label}</title>
      {props.friend.mutual ? (
        <>
          <circle cx="7" cy="4" r="3.6" />
          <circle cx="15" cy="4" r="3.6" />
          <path d="M0 15c0-4 3-6.4 7-6.4 1.6 0 3 .4 4 1.1 1-.7 2.4-1.1 4-1.1 4 0 7 2.4 7 6.4z" />
        </>
      ) : (
        <>
          <circle cx="11" cy="4" r="3.6" />
          <path d="M4 15c0-4 3-6.4 7-6.4s7 2.4 7 6.4z" />
        </>
      )}
    </svg>
  );
}

/** "Sign in with osu!", then back to the same page. */
export function loginPath(back: string): string {
  return `/api/auth/login?back=${encodeURIComponent(back)}`;
}

/** A sentence with parts of it in bold: "{name} passed you on {map}". */
export function Phrase(props: { text: string; parts: Record<string, ReactNode> }) {
  return (
    <>
      {props.text.split(/(\{\w+\})/).map((piece, index) => {
        const name = /^\{(\w+)\}$/.exec(piece)?.[1];
        return name ? <b key={index}>{props.parts[name]}</b> : piece;
      })}
    </>
  );
}

export function PlayScore(props: { play: Pick<FriendPlay, "accuracy" | "misses"> }) {
  const { t } = useI18n();
  return (
    <span className="play-score">
      {props.play.accuracy != null && `${shortAccuracy(Math.round(props.play.accuracy * 10) / 10)} `}
      {missText(t, props.play.misses)}
    </span>
  );
}
