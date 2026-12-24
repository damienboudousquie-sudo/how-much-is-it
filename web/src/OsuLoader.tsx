import { useId } from "react";

/**
 * Loading, the osu! way: a cursor glides along an endless loop and taps four circles as their
 * approach circles close. Drawn with SVG's own animations: they stay in step with each other
 * and are left alone by "reduce motion", so the loop stays smooth and even for everyone.
 */

/** Seconds for one turn: a circle every 0.8 s, its approach just under a second, the pace of a normal map. */
const LOOP = 3.2;
/** Share of its own turn at which a circle is hit. */
const HIT = 0.4;
/** The loop, with no corner anywhere, and where the circles sit on it (share of the way). */
const PATH = "M120 60C146 26 206 14 206 60C206 106 146 94 120 60C94 26 34 14 34 60C34 106 94 94 120 60Z";
const NOTES = [
  { at: 0.13, x: 169.8, y: 30.3, colour: "#ff66ab" },
  { at: 0.37, x: 169.8, y: 89.7, colour: "#ff8fd0" },
  { at: 0.63, x: 70.2, y: 30.3, colour: "#b98cff" },
  { at: 0.87, x: 70.2, y: 89.7, colour: "#7ea6ff" },
];
/** The tail: three strokes, the longest the faintest. */
const TAIL = [
  { length: 17, width: 2, opacity: 0.16 },
  { length: 11, width: 3.4, opacity: 0.28 },
  { length: 5.5, width: 5, opacity: 0.5 },
];
const SOFT = "0.33 0 0.2 1";

export function OsuLoader(props: { label?: string }) {
  const id = useId().replace(/[^\w-]/g, "");
  return (
    <div className="osu-loader" role="status">
      <svg viewBox="0 0 240 120" aria-hidden="true">
        <defs>
          <radialGradient id={`${id}glow`}>
            <stop offset="0" stopColor="#ff8fd0" stopOpacity="0.75" />
            <stop offset="1" stopColor="#ff66ab" stopOpacity="0" />
          </radialGradient>
          <path id={`${id}way`} d={PATH} />
        </defs>
        <path className="ol-way" d={PATH} />
        {NOTES.map((note, index) => {
          // Each circle runs the same animation, started so that its hit falls when the cursor is there.
          const run = { dur: `${LOOP}s`, begin: `${((note.at - HIT - 1) * LOOP).toFixed(2)}s`, repeatCount: "indefinite" } as const;
          return (
            <g key={index} transform={`translate(${note.x} ${note.y})`} opacity="0">
              <animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.1;0.24;0.44;0.56;1" calcMode="spline" keySplines={`0 0 1 1;${SOFT};0 0 1 1;${SOFT};0 0 1 1`} {...run} />
              <circle r="12" fill={note.colour} fillOpacity="0.2" stroke="#fff" strokeWidth="2">
                <animate attributeName="r" values="12;12;15.5;15.5" keyTimes={`0;${HIT};0.56;1`} calcMode="spline" keySplines={`0 0 1 1;${SOFT};0 0 1 1`} {...run} />
                <animate attributeName="fill-opacity" values="0.2;0.2;0.65;0.1;0.1" keyTimes={`0;${HIT};0.43;0.56;1`} {...run} />
              </circle>
              <circle r="30" fill="none" stroke={note.colour} strokeWidth="1.8">
                <animate attributeName="r" values="31;31;12;12" keyTimes={`0;0.1;${HIT};1`} {...run} />
                <animate attributeName="opacity" values="0;0;0.95;0.95;0;0" keyTimes={`0;0.1;0.3;${HIT};0.42;1`} {...run} />
              </circle>
              <circle r="12" fill="none" stroke={note.colour} strokeWidth="1.6" opacity="0">
                <animate attributeName="r" values="12;12;29;29" keyTimes={`0;${HIT};0.58;1`} calcMode="spline" keySplines={`0 0 1 1;0.16 0.7 0.3 1;0 0 1 1`} {...run} />
                <animate attributeName="opacity" values="0;0;0.8;0;0" keyTimes={`0;${HIT};0.41;0.58;1`} {...run} />
              </circle>
            </g>
          );
        })}
        {TAIL.map((tail) => (
          <path key={tail.length} d={PATH} pathLength="100" fill="none" stroke="#ff8fd0" strokeWidth={tail.width} strokeLinecap="round" strokeOpacity={tail.opacity} strokeDasharray={`${tail.length} ${100 - tail.length}`}>
            <animate attributeName="stroke-dashoffset" from={tail.length} to={tail.length - 100} dur={`${LOOP}s`} repeatCount="indefinite" />
          </path>
        ))}
        <g>
          <circle r="15" fill={`url(#${id}glow)`} />
          <circle r="5" fill="#fff" stroke="#ff66ab" strokeWidth="1.6" />
          <animateMotion dur={`${LOOP}s`} repeatCount="indefinite" calcMode="linear">
            <mpath href={`#${id}way`} />
          </animateMotion>
        </g>
      </svg>
      {props.label && (
        <p key={props.label} className="osu-loader-label">
          {props.label}
        </p>
      )}
    </div>
  );
}
