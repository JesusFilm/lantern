import type {DailyUpdate,WeekRecord,WeeklyGoal,GoalVisibility} from '../shared/weekly.js';
import {dailyGoalStatuses,goalStatusLabels} from '../shared/weekly.js';
import {updateDate,updateEncouragement} from './slack-update-copy.js';

const plain=(text:string)=>({type:'plain_text',text});
const option=(value:string,text:string)=>({text:plain(text),value});
export function updateView(id:string,date:string,saved:WeekRecord,current:DailyUpdate|undefined) {
 const goals=saved.plans.at(-1)?.goals??[];
 return {type:'modal',callback_id:'lantern-update',private_metadata:id,title:plain('Daily update'),submit:plain(saved.updates.some(item=>item.date===date)?'Update':'Post update'),close:plain('Cancel'),blocks:[
  {type:'section',text:plain(updateDate(date)+'\n'+updateEncouragement(id))},
  {type:'input',block_id:'update',optional:true,label:plain('Your update'),element:{type:'plain_text_input',action_id:'body',multiline:true,max_length:3000,placeholder:plain('Write your update…'),...(current?.body?{initial_value:current.body}:{})}},
  {type:'header',text:plain('This week’s goals')},
  ...goals.flatMap(goal=>{
   const status=current?.goalStatuses.find(item=>item.goalId===goal.id)?.status;
   return [
    {type:'section',text:plain(goal.text),accessory:{type:'button',action_id:'lantern-goal',text:plain('Edit'),value:goal.id}},
    {type:'input',block_id:'goal-'+goal.id,optional:true,label:plain('Status'),element:{type:'static_select',action_id:'status',options:[option('none','No status'),...dailyGoalStatuses.map(value=>option(value,goalStatusLabels[value]))],initial_option:option(status??'none',status?goalStatusLabels[status]:'No status')}},
   ];
  }),
  ...(goals.length?[]:[{type:'section',text:plain('Add your first goal for this week, then share an update.')}]),
  ...(goals.length<10?[{type:'actions',elements:[{type:'button',action_id:'lantern-goal',text:plain('Add goal'),value:'new'}]}]:[]),
 ]};
}
export interface GoalEditor {formId:string;version:number;goalId:string;create:boolean;parentViewId:string;parentViewHash:string}
export function goalView(metadata:GoalEditor,goal:WeeklyGoal|undefined,privacy:boolean) {
 const readOnly=(goal?.description?.length??0)>3000;
 return {type:'modal',callback_id:'lantern-goal',private_metadata:JSON.stringify(metadata),title:plain(metadata.create?'Add goal':'Edit goal'),close:plain('Cancel'),...(!readOnly?{submit:plain('Save goal')} : {}),blocks:readOnly?[
  {type:'section',text:plain('This goal’s details exceed Slack’s 3,000-character input limit. Edit it in Lantern. Your full details are unchanged.')},
 ]:[
  {type:'input',block_id:'goal-text',label:plain('Goal'),element:{type:'plain_text_input',action_id:'text',max_length:1000,...(goal?{initial_value:goal.text}:{})}},
  {type:'input',block_id:'goal-description',optional:true,label:plain('Details'),element:{type:'plain_text_input',action_id:'description',multiline:true,max_length:3000,...(goal?.description?{initial_value:goal.description}:{})}},
  ...(privacy?[{type:'input',block_id:'goal-visibility',label:plain('Who can see this goal?'),element:{type:'static_select',action_id:'visibility',options:[option('team','Team'),option('lead','Career lead'),option('private','Only me')],initial_option:option(goal?.visibility??'team',({team:'Team',lead:'Career lead',private:'Only me'} satisfies Record<GoalVisibility,string>)[goal?.visibility??'team'])}}]:[]),
  {type:'context',elements:[plain('Saving changes your weekly goals immediately. Your daily update stays here until you post it.')]},
 ]};
}
