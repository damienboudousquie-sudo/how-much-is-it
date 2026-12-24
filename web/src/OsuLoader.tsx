/** Loading, the osu! way: a cursor taps four circles in time with their approach circles, over and over. */

const SPOTS = [
  { x: 36, y: 74, colour: "#ff66ab" },
  { x: 82, y: 34, colour: "#66ccff" },
  { x: 128, y: 76, colour: "#b388ff" },
  { x: 172, y: 36, colour: "#ffcc22" },
];

export function OsuLoader(props: { label?: string }) {
  return (
    <div className="osu-loader" role="status">
      <svg viewBox="0 0 208 110" aria-hidden="true">
        <path className="ol-path" d="M36 74 82 34 128 76 172 36" />
        {SPOTS.map((spot, index) => (
          <g key={index} transform={`translate(${spot.x} ${spot.y})`} style={{ color: spot.colour }}>
            <g className={`ol-note ol-${index}`}>
              <circle r="15" fill="currentColor" fillOpacity="0.28" />
              <circle r="15" fill="none" stroke="#fff" strokeWidth="2.6" />
              <circle r="12" fill="none" stroke="currentColor" strokeWidth="2.6" />
              <text y="0.36em" textAnchor="middle" fontSize="12" fontWeight="800" fill="#fff">
                {index + 1}
              </text>
            </g>
            <circle className={`ol-approach ol-${index}`} r="15" fill="none" stroke="currentColor" strokeWidth="2" />
            <circle className={`ol-burst ol-${index}`} r="15" fill="none" stroke="currentColor" strokeWidth="3" />
          </g>
        ))}
        {[4, 3, 2, 1, 0].map((ghost) => (
          <g key={ghost} className="ol-cursor" style={{ animationDelay: `${ghost * 0.045}s`, opacity: ghost ? 0.34 - ghost * 0.06 : 1 }}>
            {ghost ? (
              <circle r={5.4 - ghost * 0.5} fill="#ff8ec4" />
            ) : (
              <g className="ol-tap">
                <circle r="9" fill="#ff66ab" fillOpacity="0.3" />
                <circle r="5.6" fill="#fff" stroke="#ff66ab" strokeWidth="2" />
              </g>
            )}
          </g>
        ))}
      </svg>
      {props.label && (
        <p key={props.label} className="osu-loader-label">
          {props.label}
        </p>
      )}
    </div>
  );
}
