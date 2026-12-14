/* Road to Glory reward system. Awards are derived from real Supabase-backed workspace records. */
import { appStore } from './modules/state.js';

const AWARDS = [
 {id:'first-bell',title:'First Bell',icon:'🥉',description:'Log your first genuine learning session.',goal:'1 learning session',test:s=>s.logs.length>=1},
 {id:'three-day',title:'Three-Day Warrior',icon:'🥈',description:'Show up and train on three different days.',goal:'3 active learning days',test:s=>s.days.size>=3},
 {id:'five-hours',title:'Iron Will',icon:'🏅',description:'Put five focused hours into your craft.',goal:'300 minutes logged',test:s=>s.minutes>=300},
 {id:'ten-sessions',title:'Main Event Regular',icon:'🏆',description:'Complete ten learning sessions.',goal:'10 learning sessions',test:s=>s.logs.length>=10},
 {id:'ten-tasks',title:'Tag Team Tactician',icon:'🥇',description:'Finish ten planned learning tasks.',goal:'10 completed tasks',test:s=>s.completedTasks>=10},
 {id:'skill-master',title:'Undisputed Champion',icon:'👑',description:'Reach 100% progress in at least one skill.',goal:'One skill at 100%',test:s=>s.skills.some(x=>Number(x.progress_percentage)>=100)}
];
let previousUnlocked=new Set();
let initialised=false;

function getStats(state){
 const logs=Array.isArray(state.dailyLogs)?state.dailyLogs:[];
 const days=new Set(logs.map(x=>x.log_date).filter(Boolean));
 const minutes=logs.reduce((sum,x)=>sum+Number(x.duration_minutes||0),0);
 const completedTasks=(state.allTasks||[]).filter(x=>x.status==='Completed').length;
 return {logs,days,minutes,completedTasks,skills:state.skills||[]};
}
function getStreak(days){
 let count=0;const d=new Date();
 const today=new Date(d.getFullYear(),d.getMonth(),d.getDate());
 const key=x=>`${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;
 if(!days.has(key(today)))today.setDate(today.getDate()-1);
 while(days.has(key(today))){count++;today.setDate(today.getDate()-1);}
 return count;
}
function medalCard(award,unlocked){
 const card=document.createElement('article');card.className=`arena-medal ${unlocked?'is-unlocked':'is-locked'}`;
 const status=document.createElement('span');status.className='arena-medal__status';status.textContent=unlocked?'UNLOCKED':'LOCKED';
 const icon=document.createElement('div');icon.className='arena-medal__icon';icon.textContent=unlocked?award.icon:'🔒';
 const title=document.createElement('div');title.className='arena-medal__title';title.textContent=award.title;
 const desc=document.createElement('div');desc.className='arena-medal__desc';desc.textContent=unlocked?award.description:`Goal: ${award.goal} · ${award.description}`;
 card.append(status,icon,title,desc);return card;
}
function showVictory(award){
 const overlay=document.createElement('div');overlay.className='arena-win-overlay';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','Championship medal unlocked');
 const card=document.createElement('div');card.className='arena-win-card';
 const icon=document.createElement('div');icon.className='arena-win-card__medal';icon.textContent=award.icon;
 const title=document.createElement('h3');title.textContent='TITLE UNLOCKED!';
 const p=document.createElement('p');p.textContent=`You earned: ${award.title}. ${award.description}`;
 const button=document.createElement('button');button.type='button';button.textContent='CLAIM YOUR VICTORY';button.addEventListener('click',()=>overlay.remove());
 card.append(icon,title,p,button);overlay.append(card);document.body.append(overlay);button.focus();
}
function render(state,{celebrate=false}={}){
 const host=document.getElementById('arena-medal-grid');if(!host)return;
 const stats=getStats(state);const unlocked=new Set(AWARDS.filter(a=>a.test(stats)).map(a=>a.id));
 host.replaceChildren(...AWARDS.map(a=>medalCard(a,unlocked.has(a.id))));
 const count=document.getElementById('arena-medal-count');if(count)count.textContent=`${unlocked.size} / ${AWARDS.length} MEDALS`;
 const streak=document.getElementById('arena-streak-count');if(streak)streak.textContent=String(getStreak(stats.days));
 if(celebrate){const newly=AWARDS.find(a=>unlocked.has(a.id)&&!previousUnlocked.has(a.id));if(newly)showVictory(newly);}
 previousUnlocked=unlocked;initialised=true;
}
function refresh(){render(appStore.getState());}
document.addEventListener('DOMContentLoaded',()=>{
 render(appStore.getState());
 appStore.subscribe((state)=>{
  const before=previousUnlocked;
  render(state,{celebrate:initialised&&before.size>0});
 });
});
