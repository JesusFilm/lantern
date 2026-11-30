const prompts=[
  'Small steps count. What moved forward today, and where could a teammate help?',
  'What did you learn today? Share a win, a surprise, or a useful next step.',
  'Give the team a little window into your day: what clicked, what’s tricky, and what’s next?',
  'Progress comes in all sizes. What’s one thing you’re glad you moved forward today?',
  'Got a small win or a knot to untangle? Share it here — we make better progress together.',
  'Your work might unlock someone else’s next step. What would be useful for the team to know?',
  'What’s clearer today than it was yesterday? Share what you discovered and where you’re heading.',
  'A good question can be progress too. What did you try, learn, or need a hand with today?',
  'Let’s celebrate the little things. What went well today, and what would make tomorrow easier?',
  'Behind every goal are small steps. Which ones did you take today?',
  'Bring the team along: what’s taking shape, and where would another perspective help?',
  'What’s today’s bright spot? Share a bit of progress, a lesson, or a helpful question.',
  'Some days are about shipping; others are about figuring things out. What was yours about?',
  'What’s one thing a teammate could learn from your day? The messy middle counts too.',
  'Put a little light on your progress. What changed today, and what’s your next step?',
  'A fresh pair of eyes can make a difference. What are you working through today?',
  'What deserves a tiny celebration today? Add any roadblocks or requests for help along the way.',
  'Tell us the story behind the progress: what did you explore, improve, or get unstuck?',
  'No grand finale needed. Share the next small step, something you learned, or a hand you could use.',
  'What would you like your teammates to know before tomorrow? Wins, questions, and work in progress all belong here.'
 ];

export function updateEncouragement(id:string) {return prompts[parseInt(id.slice(0,8),16)%prompts.length]!;}
export function updateDate(date:string) {
 const value=new Date(date+'T12:00:00Z'),day=value.getUTCDate();
 const suffix=day%100>=11&&day%100<=13?'th':({1:'st',2:'nd',3:'rd'}[day%10]??'th');
 return new Intl.DateTimeFormat('en-NZ',{weekday:'long',timeZone:'UTC'}).format(value)+', '+day+suffix+' of '+new Intl.DateTimeFormat('en-NZ',{month:'long',timeZone:'UTC'}).format(value);
}
