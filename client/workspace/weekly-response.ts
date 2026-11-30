import { dailyGoalStatuses, type WeeklyPlan } from '../../shared/weekly.js';

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function integer(value: unknown, minimum: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function validLink(link: unknown) {
  if (!object(link)) return false;
  if (link.kind === 'focus') {
    const target = link.target;
    return typeof link.focusId === 'string' && typeof link.title === 'string' &&
      (target === undefined || (object(target) && integer(target.version, 1) && integer(target.section, 0) &&
        (target.goal === null || integer(target.goal, 0)) && typeof target.objective === 'string' &&
        (target.goalText === undefined || typeof target.goalText === 'string')));
  }
  return (link.kind === 'project' || link.kind === 'repository' || link.kind === 'issue' || link.kind === 'other') &&
    typeof link.label === 'string' && typeof link.url === 'string' && /^https?:\/\//i.test(link.url);
}

function validGoal(goal: unknown) {
  return object(goal) && typeof goal.id === 'string' && typeof goal.text === 'string' &&
    (goal.description === undefined || typeof goal.description === 'string') &&
    (goal.completed === undefined || typeof goal.completed === 'boolean') &&
    (goal.visibility === undefined || goal.visibility === 'team' || goal.visibility === 'lead' || goal.visibility === 'private') &&
    Array.isArray(goal.links) && goal.links.every(validLink);
}

function validPlan(plan: unknown): plan is WeeklyPlan {
  return object(plan) && integer(plan.version, 1) && typeof plan.createdAt === 'string' &&
    Array.isArray(plan.goals) && plan.goals.length > 0 && plan.goals.every(validGoal);
}

function validUpdate(update: unknown) {
  return object(update) && typeof update.id === 'string' && typeof update.date === 'string' &&
    typeof update.body === 'string' && typeof update.createdAt === 'string' && integer(update.planVersion, 1) &&
    (update.rank === undefined || integer(update.rank, 1)) &&
    (update.points === undefined || integer(update.points, 0)) &&
    (update.postedAt === undefined || typeof update.postedAt === 'string') &&
    Array.isArray(update.goalStatuses) && update.goalStatuses.every(flag =>
      object(flag) && typeof flag.goalId === 'string' && dailyGoalStatuses.some(status => status === flag.status));
}

export function checkedWeeklyPlan(saved: unknown, week: string, minimumVersion: number): WeeklyPlan | undefined {
  if (!object(saved) || saved.week !== week || !Array.isArray(saved.plans) || !saved.plans.every(validPlan) ||
      !Array.isArray(saved.updates) || !saved.updates.every(validUpdate) ||
      (saved.drafts !== undefined && (!Array.isArray(saved.drafts) || !saved.drafts.every(draft =>
        validUpdate(draft) && typeof draft.supersededByPublication === 'boolean')))) {
    throw new Error('Invalid weekly plan response.');
  }
  const latest = saved.plans.at(-1);
  if ((latest?.version ?? 0) < minimumVersion) throw new Error('Invalid weekly plan revision.');
  return latest;
}
