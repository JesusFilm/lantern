import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

test('scheduled payroll verifies dated schedules separately from leave and never skips a leave-only refresh',()=>{
 const result=spawnSync('/usr/bin/python3',['-B','-c',`
import copy, datetime as dt, sys
sys.path.insert(0,'tools/availability')
from scheduled_payroll import current, verify
observed='2026-12-16T00:00:00.000Z'
people={'staff':'member'}
source={'source':'ipayroll','observedAt':observed,'stale':False}
work={'memberId':'member','source':'ipayroll','observedAt':observed,'stale':False,'status':'non-working','scheduledHours':0}
view={'sources':[source],'workdays':[work],'notices':[]}
assert current(view,people,dt.date(2026,12,16))
for change in [{}, {'workdays':[]}, {'workdays':[{**work,'status':'unknown'}]}, {'workdays':[{**work,'stale':True}]}, {'workdays':[{**work,'observedAt':'2026-12-15T00:00:00.000Z'}]}]:
 candidate=copy.deepcopy(view)
 if not change: candidate.pop('workdays')
 else: candidate.update(change)
 assert not current(candidate,people,dt.date(2026,12,16))
assert not current(view,people,dt.date(2026,12,17))
schedule={'kind':'work-schedule','externalPersonId':'staff','startDate':'2026-12-16','endDate':'2026-12-17','days':[{'workingHours':0,'workingDays':0},{'workingHours':5,'workingDays':1}]}
leave={'kind':'leave','externalPersonId':'staff','startDate':'2026-12-17','endDate':'2026-12-17','partialDuration':{'amount':2,'unit':'hours'}}
snapshot={'source':'ipayroll','complete':True,'observedAt':observed,'records':[schedule,leave]}
tomorrow={**view,'workdays':[{**work,'status':'working','scheduledHours':5}],'notices':[{'memberId':'member','evidence':[{'source':'ipayroll','startDate':'2026-12-17','endDate':'2026-12-17','partialDuration':leave['partialDuration']}]}]}
views={'2026-12-16':view,'2026-12-17':tomorrow}
calls=[]
def read(day):
 calls.append(day)
 return views[day]
assert verify(snapshot,people,read,dt.date(2026,12,16))=={'schedules':1,'verifiedDates':2}
assert len(calls)==2
for changed in [{**work,'status':'working'},{**work,'scheduledHours':5},{**work,'source':'manual'},{**work,'stale':True},{**work,'observedAt':'old'}]:
 views['2026-12-16']={**view,'workdays':[changed]}
 try: verify(snapshot,people,read,dt.date(2026,12,16))
 except ValueError: pass
 else: raise AssertionError('incorrect workday read-back accepted')
views['2026-12-16']=view
views['2026-12-17']={**tomorrow,'notices':[]}
try: verify(snapshot,people,read,dt.date(2026,12,16))
except ValueError: pass
else: raise AssertionError('missing leave evidence accepted')
try: verify({**snapshot,'records':[leave]},people,read,dt.date(2026,12,16))
except ValueError: pass
else: raise AssertionError('leave-only worker snapshot accepted')
print('verified')
`],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.equal(result.stdout.trim(),'verified');
});
