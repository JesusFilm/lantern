import { Router, type Request } from 'express';
import type { Pool } from 'pg';
import { teamCalendarDay } from '../shared/team-points.js';
import { requireFeature, type FeatureConfig } from './features.js';
import { AccessError } from './membership.js';
import { teamPointsStore } from './team-points.js';

export function teamPointsRoutes(db: Pool, requireUser: (req: Request) => Promise<{id:string;email:string;departmentId?:string}>, features: FeatureConfig, path='/api/team-points', now: () => Date = () => new Date()) {
  const router=Router(),store=teamPointsStore(db);
  router.get(path, async(req,res)=>{
    const user=await requireUser(req); requireFeature(features,'weekly-publishing',user.email);
    const date=req.query.date ?? teamCalendarDay(now());
    if(Object.keys(req.query).some(key=>key!=='date') || typeof date!=='string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)
      || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)
      throw new AccessError(400,'Choose a valid calendar date.');
    res.json(await store.day(user.id,date,user.departmentId));
  });
  return router;
}
