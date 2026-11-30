import messages from './slack-reminders.json' with {type:'json'};

export interface ReminderScore {weeklyPoints:number;nextPlace:number}
/** Stable per-member rotation; each due hour advances through the reviewed collection. */
export function slackReminder(memberId:string,date:string,hour:number,score?:ReminderScore):string {
 const day=Math.floor(Date.parse(date+'T00:00:00Z')/86400000);
 const offset=Array.from(memberId).reduce((total,character)=>total+character.codePointAt(0)!,0);
 const index=((day*7+hour-10+offset)%messages.length+messages.length)%messages.length;
 const lines=[messages[index]!];
 if(score) {
  lines.push(score.weeklyPoints>0?`You’ve earned ${score.weeklyPoints} ${score.weeklyPoints===1?'point':'points'} this week—keep the momentum going!`:'Every shared update is a chance to learn together and get your weekly score moving.');
  const place=score.nextPlace;
  if(place>=1&&place<=3)lines.push(`At this check, ${['first','second','third'][place-1]} place (${[5,3,2][place-1]} points) is still available for today’s update.`);
 }
 return lines.join('\n\n');
}
