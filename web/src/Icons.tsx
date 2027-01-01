import type { ReactNode } from "react";

/** Icons of the menu: same frame, same stroke, drawn around the middle so that they line up. */
function Icon(props: { children: ReactNode }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {props.children}
    </svg>
  );
}

/** A hit circle and its approach circle. */
export const MapsIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="9.5" />
    <circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none" />
  </Icon>
);

export const DiceIcon = () => (
  <Icon>
    <rect x="3" y="3" width="18" height="18" rx="4.5" />
    <g fill="currentColor" stroke="none">
      <circle cx="8" cy="8" r="1.6" />
      <circle cx="16" cy="8" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="8" cy="16" r="1.6" />
      <circle cx="16" cy="16" r="1.6" />
    </g>
  </Icon>
);

export const BackIcon = () => (
  <Icon>
    <path d="M14.5 5.5 8 12l6.5 6.5" />
  </Icon>
);

export const ForwardIcon = () => (
  <Icon>
    <path d="M9.5 5.5 16 12l-6.5 6.5" />
  </Icon>
);

export const FriendsIcon = () => (
  <Icon>
    <circle cx="8.5" cy="8" r="3.7" />
    <path d="M1.8 19.5c0-3.6 2.9-6 6.7-6s6.7 2.4 6.7 6" />
    <path d="M15.6 4.6a3.7 3.7 0 0 1 0 6.8M18.2 14.2c2.4.8 4 2.7 4 5.3" />
  </Icon>
);

export const PlayersIcon = () => (
  <Icon>
    <path d="M4 20.5v-6.5h5v6.5M9.5 20.5V8.5h5v12M15 20.5v-9h5v9M2.5 20.5h19" />
    <path d="M12 2.6v2.6" />
  </Icon>
);

export const ReplayIcon = () => (
  <Icon>
    <path d="M3.4 9.2A9.2 9.2 0 1 1 2.8 12" />
    <path d="M3 4v5.2h5.2" />
    <path d="M10 8.6v6.8l5.6-3.4z" fill="currentColor" strokeWidth="1.4" />
  </Icon>
);
