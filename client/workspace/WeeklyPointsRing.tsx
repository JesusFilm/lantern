export function WeeklyPointsRing({ points, compact = false }: { points: number; compact?: boolean }) {
  const maximum = 25;
  return <div className="weekly-points-ring" role={compact ? "img" : "progressbar"} aria-label={compact ? `${points} of ${maximum} points this week` : "Weekly points"}
    aria-valuemin={compact ? undefined : 0} aria-valuemax={compact ? undefined : maximum} aria-valuenow={compact ? undefined : points}
    aria-valuetext={compact ? undefined : `${points} of ${maximum} points, Monday–Friday`}
    title={compact ? `${points} of ${maximum} points this week` : `${points} of ${maximum} points, Monday–Friday`}>
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle className="weekly-points-track" cx="32" cy="32" r="28" />
      <circle className="weekly-points-fill" cx="32" cy="32" r="28" pathLength="100"
        strokeDasharray="100" strokeDashoffset={100 - Math.min(points / maximum, 1) * 100} />
    </svg>
    <span className="weekly-points-value">{points}/{maximum}{!compact && <small>points</small>}</span>
  </div>;
}
