import type { PoolClient } from 'pg';
import { lessons, startHere } from '../shared/guide-lessons.js';
import { objectiveTypes, objectiveTypeWorkshop } from '../shared/objective-types.js';
import { readDirection } from './direction.js';

export async function readMemberGuide(db: PoolClient, userId: string) {
  const { mission, initiatives } = await readDirection(db, userId);
  const writing = lessons();
  return {
    lanternGuide: {
      startHere, objectiveTypes, objectiveTypeWorkshop,
      objectives: writing.Objectives,
      smartGoals: writing['SMART goals'],
    },
    departmentDirection: {
      mission: mission.trim() || null,
      initiatives: initiatives.filter(item => !item.archived)
        .map(({ id, name, description }) => ({ id, name, description: description ?? '' })),
    },
  };
}
