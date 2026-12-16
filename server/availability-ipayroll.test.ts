import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import express from 'express';

test('payroll collector signs in, verifies the complete calendar window and preserves scheduled partial days', async () => {
  const app=express();app.use(express.urlencoded({extended:false}));
  app.get('/login',(_req,res)=>res.send('<form action="/j_spring_security_check" method="post"><input type="hidden" name="_csrf" value="fixture-csrf"><input name="j_username"><input name="j_password" type="password"></form>'));
  app.post('/j_spring_security_check',(req,res)=>{
    if(req.body.j_username!=='fixture-user'||req.body.j_password!=='fixture-password'||req.body._csrf!=='fixture-csrf')return res.sendStatus(401);
    res.cookie('fixture','pending');res.redirect('/2fa/checkCode');
  });
  app.get('/2fa/checkCode',(req,res)=>req.headers.cookie==='fixture=pending'?res.send('<form action="/2fa/verify"><input name="code"><input type="hidden" name="_ip" value="fixture-2fa"></form>'):res.sendStatus(401));
  app.post('/2fa/verify',(req,res)=>{
    if(req.headers.cookie!=='fixture=pending'||req.body.code!=='287082'||req.body._ip!=='fixture-2fa')return res.sendStatus(401);
    res.cookie('fixture','signed-in');res.redirect('/42/people/requests');
  });
  app.use((req,res,next)=>req.headers.cookie==='fixture=signed-in'?next():res.sendStatus(401));
  const requests='<select><option value="approved" selected="selected">Approved</option></select><table id="results"><tr><th>Name</th><th>Leave Type</th><th>Hours/Days</th><th>First Day</th><th>Last Day</th><th>Status</th></tr></table><a href="/42/reports/leave/calendar">Leave Calendar</a>';
  let transition=false,calendarSeen=false,quantityFormat:string|null=null;
  app.get('/42/people/requests',(req,res)=>res.send(req.query.filter==='closed'?'<table id="results"><tr><th>Request</th></tr><tr><td><a href="/42/approver/1/leave/request/101">Closed</a></td></tr><tr><td><a href="/42/approver/2/leave/request/102">Closed</a></td></tr></table>':quantityFormat!==null||transition&&calendarSeen?requests.replace('</table>',`<tr><td><a href="/42/approver/1/leave/request/101">Example One</a></td><td>Annual Leave</td><td>${quantityFormat??'0.00 of 8.00 hr(s)'}</td><td>31-Dec-2026</td><td>31-Dec-2026</td><td>Approved</td></tr></table>`):requests));
  let incomplete=false,scheduleFailure=false,projectionMismatch=false;
  const calendar=(start:string,end:string)=>`<form action="/42/reports/leave/calendar" method="post"><input name="dateFrom" value="${start}"><input name="dateTo" value="${end}"><input name="filter" type="hidden" value="0"><input name="_ip" type="hidden" value="fixture-ip"></form><table id="results"><tr><td></td><td></td><td></td><td>December \n 2026</td><td>January \n 2027</td></tr><tr><th>Id</th><th>Name</th><th>Cost Centre</th><th>Leave Approver Group</th><th data-date="2026-12-31">31</th><th data-date="2026-12-1">1</th></tr><tr><td>1</td><td><a href="/42/approver/1/leave/history">Example One</a></td><td>example</td><td>example</td><td><span class="leave-label" title="Tue: AL (Processed Annual Leave) &lt;br /&gt;8h">AL</span></td><td></td></tr><tr><td>2</td><td><a href="/42/approver/2/leave/history">Example Two</a></td><td>example</td><td>example</td><td></td><td><span class="leave-label" title="Wed: SICK (Processed Sick Leave) &lt;br /&gt;0.5d">SICK</span></td></tr></table>`;
  app.get('/42/reports/leave/calendar',(_req,res)=>res.send(calendar('01-Dec-2026','31-Dec-2026')));
  app.post('/42/reports/leave/calendar',(req,res)=>{
    if(req.body._ip!=='fixture-ip'||req.body.filter!=='0')return res.sendStatus(403);
    calendarSeen=true;
    res.send(calendar(req.body.dateFrom,incomplete?'30-Dec-2026':req.body.dateTo).replace('</table>','<tr><td>3</td><td><a href="/42/approver/3/leave/history">No requests</a></td><td>example</td><td>example</td><td></td><td></td></tr></table>'));
  });
  app.get('/42/approver/:id/leave/history',(_req,res)=>res.send('<p>History</p>'));
  app.get('/42/approver/:id/leave/request/:request',(req,res)=>res.send(`<form><input id="EID" type="hidden" value="100${req.params.id}"></form>`));
  app.get('/42/people/:id/leave/project',(req,res)=>res.send(`<form action="/42/people/${projectionMismatch?'999':req.params.id}/leave/project"><input id="EID" type="hidden" value="100${req.params.id}"></form>`));
  app.get('/42/approver/:id/leave/request/ajax/calculateDaysAndHours',(req,res)=>req.query.eid===`100${req.params.id}`?res.json({numberOfWorkingDays:req.params.id==='1'&&req.query.leaveFromDate==='01-Jan-2027'?'0':'1',numberOfWorkingHours:scheduleFailure?'NaN':req.params.id==='1'&&req.query.leaveFromDate==='01-Jan-2027'?'0':'8.00'}):res.sendStatus(400));
  const server=createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address&&typeof address!=='string');
  try {
    const code="import {Client} from './tools/availability/ipayroll.ts';import {normalize} from './tools/availability/normalize.ts';import {readLimited} from './tools/availability/runtime.ts';const c=new Client(process.argv[1],()=>59);await c.login(JSON.parse(await readLimited(process.stdin)));const r=await c.collectTeam('2026-12-31','2027-01-01');console.log(JSON.stringify(normalize({source:'ipayroll',complete:true,observedAt:'2026-12-15T00:00:00.000Z',coverageStart:'2026-12-31',coverageEnd:'2027-01-01',entries:r.entries,schedules:r.schedules})));";
    const child=spawn(process.execPath,['--input-type=module','-e',code,`http://127.0.0.1:${address.port}`]);
    let output='',errors='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>errors+=chunk);
    child.stdin.end(JSON.stringify({username:'fixture-user',password:'fixture-password',totp_key:'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'}));
    const status=await new Promise<number|null>((resolve,reject)=>{child.on('close',resolve);child.on('error',reject);});
    assert.equal(status,0,errors);
    const schedules=JSON.parse(output).records.filter((r:{kind:string})=>r.kind==='work-schedule');
    assert.equal(schedules.length,3);
    assert.deepEqual(schedules[0].days,[{workingHours:8,workingDays:1},{workingHours:0,workingDays:0}]);
    assert.equal(schedules[0].externalPersonId,'42:1');
    assert.deepEqual(schedules[2].days,[{workingHours:8,workingDays:1},{workingHours:8,workingDays:1}],'a member without previous leave requests still has verified workdays');
    const records=JSON.parse(output).records.filter((r:{kind:string})=>r.kind!=='work-schedule');
    assert.equal(records.length,2);
    assert.equal(records[0].externalPersonId,'42:1');assert.equal(records[0].startDate,'2026-12-31');assert.equal(records[0].partialDuration,undefined);
    assert.equal(records[1].externalPersonId,'42:2');assert.deepEqual(records[1].partialDuration,{amount:0.5,unit:'days'});
    for(const sensitive of ['fixture-password','fixture-csrf','Example One','Sick Leave'])assert.ok(!output.includes(sensitive));
    for (const [format, partial] of [
      ['\n\t\u00a0 2.00   hr(s)\n', {amount:2,unit:'hours'}],
      ['\n\t0.50   day(s)\n', {amount:0.5,unit:'days'}],
      ['0.00 of 2.00 hr(s)', {amount:2,unit:'hours'}],
    ] as const) {
      quantityFormat=format;
      const approved=spawn(process.execPath,['--input-type=module','-e',code,`http://127.0.0.1:${address.port}`]);
      let approvedOutput='',approvedErrors='';approved.stdout.on('data',chunk=>approvedOutput+=chunk);approved.stderr.on('data',chunk=>approvedErrors+=chunk);
      approved.stdin.end(JSON.stringify({username:'fixture-user',password:'fixture-password',totp_key:'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'}));
      assert.equal(await new Promise<number|null>((resolve,reject)=>{approved.on('close',resolve);approved.on('error',reject);}),0,approvedErrors);
      const leave=JSON.parse(approvedOutput).records.filter((record:{kind:string})=>record.kind==='leave');
      assert.equal(leave.length,2,'approved request replaces its overlapping processed entry');
      const request=leave.find((record:{sourceId:string})=>record.sourceId==='request:42:101');
      assert.deepEqual(request.partialDuration,partial);
      assert.equal(request.startDate,'2026-12-31');
    }
    quantityFormat=null;
    for(const failure of ['incomplete','transition','schedule','projection','quantity']) {
    incomplete=failure==='incomplete';transition=failure==='transition';scheduleFailure=failure==='schedule';projectionMismatch=failure==='projection';calendarSeen=false;
    quantityFormat=failure==='quantity'?'2 fortnight(s)':null;
    const failed=spawn(process.execPath,['--input-type=module','-e',code,`http://127.0.0.1:${address.port}`]);
    let failedOutput='';failed.stdout.on('data',chunk=>failedOutput+=chunk);failed.stderr.resume();
    failed.stdin.end(JSON.stringify({username:'fixture-user',password:'fixture-password',totp_key:'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'}));
    assert.equal(await new Promise<number|null>((resolve,reject)=>{failed.on('close',resolve);failed.on('error',reject);}),1);
    assert.equal(failedOutput,'','an incomplete or changing source cannot produce a clearing snapshot');
    }
  } finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('personal payroll collection reads every request page and processed history without importing holidays or pending leave', async () => {
  const app=express();app.use(express.urlencoded({extended:false}));
  app.get('/login',(_req,res)=>res.send('<form action="/j_spring_security_check"><input name="j_username"><input type="password" name="j_password"></form>'));
  app.post('/j_spring_security_check',(_req,res)=>{res.cookie('fixture','personal');res.redirect('/webkiosk/');});
  app.use((req,res,next)=>req.headers.cookie==='fixture=personal'?next():res.sendStatus(401));
  app.get('/webkiosk/',(_req,res)=>res.send('<p>Employee app</p>'));
  app.get('/api/v1/webkiosk',(_req,res)=>res.json({organisation:{organisationNumber:42},employeeId:1002,internalId:'2',username:'fixture-person'}));
  let transition=false,historySeen=false;
  app.get('/api/v1/webkiosk/leaves/history',(_req,res)=>{historySeen=true;res.json([
    {fromDate:'15-Dec-2026',toDate:'15-Dec-2026',taken:'0.50',leaveBalanceType:{leaveType:'Annual',unit:'days'},payElementDescription:'Annual Leave',reason:'Private reason',payrollEmployeeId:999999,approved:false,leaveRequest:false},
    {fromDate:'25-Dec-2026',toDate:'25-Dec-2026',taken:'1.00',leaveBalanceType:{leaveType:'Public Holiday',unit:'days'},payElementDescription:'Public Holiday'},
  ]);});
  const pages:number[]=[];
  app.get('/api/v1/webkiosk/leaves',(req,res)=>{
    const page=Number(req.query.page);pages.push(page);
    if(transition&&historySeen)return res.json({links:[],page:{number:0,totalPages:1,totalElements:1,size:1},content:[{requestId:'1',status:'Pending'}]});
    res.json({links:[],page:{number:page,totalPages:2,totalElements:2,size:1},content:[{requestId:String(page+1),status:page===0?'Pending':'Approved',leaveFromDate:'16-Dec-2026',leaveToDate:'16-Dec-2026',hours:2,days:0.25,leaveBalanceType:{unit:'hours',leaveType:'Annual'},payElement:'Annual Leave',reason:'Private reason'}]});
  });
  app.get('/api/v1/webkiosk/leaves/calculateHoursFromDays/:from/:to',(_req,res)=>res.json({numberOfWorkingDays:1,numberOfWorkingHours:8}));
  const server=createServer(app);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address&&typeof address!=='string');
  try {
    const code="import {Client} from './tools/availability/ipayroll.ts';import {normalize} from './tools/availability/normalize.ts';import {readLimited} from './tools/availability/runtime.ts';const c=new Client(process.argv[1]);await c.login(JSON.parse(await readLimited(process.stdin)));const r=await c.collectPersonal('2026-12-01','2026-12-31');console.log(JSON.stringify(normalize({source:'ipayroll',complete:true,observedAt:'2026-12-15T00:00:00.000Z',coverageStart:'2026-12-01',coverageEnd:'2026-12-31',entries:r.entries})));";
    const child=spawn(process.execPath,['--input-type=module','-e',code,`http://127.0.0.1:${address.port}`]);
    let output='',errors='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>errors+=chunk);child.stdin.end(JSON.stringify({username:'fixture-user',password:'fixture-password',totp_key:'JBSWY3DPEHPK3PXP'}));
    const status=await new Promise<number|null>((resolve,reject)=>{child.on('close',resolve);child.on('error',reject);});
    assert.equal(status,0,errors);assert.deepEqual([...new Set(pages)],[0,1]);
    const records=JSON.parse(output).records;assert.equal(records.length,2);
    assert.deepEqual(records.map((r:{externalPersonId:string})=>r.externalPersonId),['42:2','42:2']);
    assert.deepEqual(records.map((r:{partialDuration:unknown})=>r.partialDuration),[{amount:0.5,unit:'days'},{amount:2,unit:'hours'}]);
    for(const sensitive of ['fixture-password','Private reason','Annual Leave','999999'])assert.ok(!output.includes(sensitive));
    transition=true;historySeen=false;
    const failed=spawn(process.execPath,['--input-type=module','-e',code,`http://127.0.0.1:${address.port}`]);let failedOutput='';
    failed.stdout.on('data',chunk=>failedOutput+=chunk);failed.stderr.resume();failed.stdin.end(JSON.stringify({username:'fixture-user',password:'fixture-password',totp_key:'JBSWY3DPEHPK3PXP'}));
    assert.equal(await new Promise<number|null>((resolve,reject)=>{failed.on('close',resolve);failed.on('error',reject);}),1);
    assert.equal(failedOutput,'','processing a request mid-read must withhold the snapshot');
  } finally {server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
