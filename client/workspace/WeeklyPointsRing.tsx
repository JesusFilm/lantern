export function WeeklyPointsRing({ points }: { points: number }) {
  const maximum = 25;
  return <div className="weekly-points-ring" role="progressbar" aria-label="Weekly points"
    aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={points}
    aria-valuetext={`${points} of ${maximum} points, Monday–Friday`}
    title={`${points} of ${maximum} points, Monday–Friday`}>
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle className="weekly-points-track" cx="32" cy="32" r="28" />
      <circle className="weekly-points-fill" cx="32" cy="32" r="28" pathLength="100"
        strokeDasharray="100" strokeDashoffset={100 - Math.min(points / maximum, 1) * 100} />
    </svg>
    <span className="weekly-points-value">{points}/{maximum}<small>points</small></span>
  </div>;
}
