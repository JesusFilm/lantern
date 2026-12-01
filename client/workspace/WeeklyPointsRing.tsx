export function WeeklyPointsRing({ points, totalOnly = false }: { points: number; totalOnly?: boolean }) {
  const maximum = 25;
  return <div className="weekly-points-ring" role={totalOnly ? "img" : "progressbar"} aria-label={totalOnly ? `${points} points this week` : "Weekly points"}
    aria-valuemin={totalOnly ? undefined : 0} aria-valuemax={totalOnly ? undefined : maximum} aria-valuenow={totalOnly ? undefined : points}
    aria-valuetext={totalOnly ? undefined : `${points} of ${maximum} points, Monday–Friday`}
    title={totalOnly ? `${points} points this week` : `${points} of ${maximum} points, Monday–Friday`}>
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle className="weekly-points-track" cx="32" cy="32" r="28" />
      <circle className="weekly-points-fill" cx="32" cy="32" r="28" pathLength="100"
        strokeDasharray="100" strokeDashoffset={totalOnly ? 0 : 100 - Math.min(points / maximum, 1) * 100} />
    </svg>
    <span className="weekly-points-value">{points}{!totalOnly && `/${maximum}`}<small>points</small></span>
  </div>;
}
