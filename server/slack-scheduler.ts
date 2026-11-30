interface ScheduledBot {tick():Promise<{failures:number}>}

/** PostgreSQL claims prevent cross-process duplicates; this bounds local work. */
export function startSlackScheduler(bot:ScheduledBot,report:(failures:number)=>void=()=>{}) {
 let running:Promise<void>|undefined,stopped=false;
 function tick() {
  if(stopped||running)return;
  running=(async()=>{
   try {const result=await bot.tick();if(result.failures)report(result.failures);}
   catch {report(1);}
   finally {running=undefined;}
  })();
 }
 const timer=setInterval(tick,60000);timer.unref();tick();
 return async()=>{stopped=true;clearInterval(timer);await running;};
}
