import type { Pool } from 'pg';
import type { TeamPoints, TeamPointsMember } from '../shared/team-points.js';
import { teamTimezone } from '../shared/team-points.js';
import { AccessError, membership, membershipWrite } from './membership.js';

export function teamPointsStore(db: Pool) {
  return {
    day(userId: string, date: string, expectedDepartmentId?: string): Promise<TeamPoints> {
      return membershipWrite(db, async client => {
        const department = await membership(client, userId);
        if (!department || expectedDepartmentId && department.id !== expectedDepartmentId)
          throw new AccessError(403, 'Active department membership is required.');
        const start = await client.query<{ week: string; nextPlace: number }>(`SELECT to_char(date_trunc('week',$1::date),'YYYY-MM-DD') AS week,
          (SELECT coalesce(max(rank),0)+1 FROM daily_update_points WHERE department_id=$2 AND update_date=$1::date) AS "nextPlace"`, [date,department.id]);
        const week = start.rows[0]!.week;
        const result = await client.query<TeamPointsMember>(`SELECT u.id,u.name,u.github_username AS "githubUsername",
          coalesce(today.points,0) AS "dailyPoints",today.rank,today.posted_at AS "postedAt",
          coalesce((SELECT sum(p.points)::integer FROM daily_update_points p WHERE p.user_id=u.id AND p.department_id=$1
            AND p.update_date>=$3::date AND p.update_date<$3::date+7),0) AS "weeklyPoints"
          FROM memberships m JOIN users u ON u.id=m.user_id
          LEFT JOIN daily_update_points today ON today.user_id=u.id AND today.department_id=$1 AND today.update_date=$2::date
          WHERE m.department_id=$1 AND m.deleted_at IS NULL ORDER BY lower(u.name),u.id`, [department.id,date,week]);
        return {date,week,timezone:teamTimezone,nextPlace:start.rows[0]!.nextPlace,members:result.rows,
          podium:result.rows.filter(member=>member.rank!==null && member.rank<=3).sort((a,b)=>a.rank!-b.rank!)};
      });
    },
  };
}
