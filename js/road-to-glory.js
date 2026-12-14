/* Road to Glory: real-data rewards driven by the existing Supabase workspace store. */
import { appStore } from './modules/state.js';

const AWARDS = [
  { id: 'first-bell', title: 'First Bell', icon: '🥉', goal: 'Log your first session', detail: 'Your learning journey has officially begun.', test: s => s.logs.length >= 1 },
  { id: 'three-day-warrior', title: 'Three-Day Warrior', icon: '🥈', goal: 'Study on 3 different dates', detail: 'Consistency is how champions are made.', test: s => s.days.size >= 3 },
  { id: 'iron-will', title: 'Iron Will', icon: '🏅', goal: 'Log 5 hours of learning', detail: 'Five focused hours. No shortcuts.', test: s => s.minutes >= 300 },
  { id: 'main-event', title: 'Main Event Regular', icon: '🏆', goal: 'Complete 10 learning sessions', detail: 'You keep showing up when it matters.', test: s => s.logs.length >= 10 },
  { id: 'tag-team', title: 'Tag Team Tactician', icon: '🥇', goal: 'Complete 10 planned tasks', detail: 'Every completed task moves the whole team forward.', test: s => s.completedTasks >= 10 },
  { id: 'undisputed', title: 'Undisputed Champion', icon: '👑', goal: 'Finish every task for one skill', detail: 'One skill. Every task completed. Undisputed.', test: s => s.skillProgress.some(x => x.total > 0 && x.done === x.total) }
];

let previousUnlocked = new Set();
let baselineReady = false;
let sawDailyLoad = false;
let lastStateKey = '';

function getStats(state) {
  const logs = Array.isArray(state.dailyLogs) ? state.dailyLogs : [];
  const tasks = Array.isArray(state.allTasks) ? state.allTasks : [];
  const skills = Array.isArray(state.skills) ? state.skills : [];
  const days = new Set(logs.map(x => x.log_date).filter(Boolean));
  const minutes = logs.reduce((sum, x) => sum + Number(x.duration_minutes || 0), 0);
  const completedTasks = tasks.filter(x => x.status === 'Completed').length;
  const skillProgress = skills.map(skill => {
    const related = tasks.filter(task => task.skill_id === skill.id);
    return { total: related.length, done: related.filter(task => task.status === 'Completed').length };
  });
  return { logs, days, minutes, completedTasks, skillProgress };
}

function streakLength(days) {
  const fmt = d => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  const cursor = new Date(); cursor.setHours(0,0,0,0);
  if (!days.has(fmt(cursor))) cursor.setDate(cursor.getDate()-1);
  let streak = 0;
  while (days.has(fmt(cursor))) { streak++; cursor.setDate(cursor.getDate()-1); }
  return streak;
}

function medalCard(award, unlocked) {
  const card = document.createElement('article');
  card.className = 'arena-medal ' + (unlocked ? 'is-unlocked' : 'is-locked');
  const status = document.createElement('span'); status.className = 'arena-medal__status'; status.textContent = unlocked ? 'UNLOCKED' : 'LOCKED';
  const icon = document.createElement('div'); icon.className = 'arena-medal__icon'; icon.textContent = unlocked ? award.icon : '🔒';
  const title = document.createElement('div'); title.className = 'arena-medal__title'; title.textContent = award.title;
  const desc = document.createElement('div'); desc.className = 'arena-medal__desc'; desc.textContent = unlocked ? award.detail : 'Goal: ' + award.goal;
  card.append(status, icon, title, desc);
  return card;
}

function celebrate(award) {
  if (document.querySelector('.arena-win-overlay')) return;
  const overlay = document.createElement('div'); overlay.className = 'arena-win-overlay';
  overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true'); overlay.setAttribute('aria-label','Championship medal unlocked');
  const panel = document.createElement('div'); panel.className = 'arena-win-card';
  const medal = document.createElement('div'); medal.className = 'arena-win-card__medal'; medal.textContent = award.icon;
  const heading = document.createElement('h3'); heading.textContent = 'CHAMPION MOMENT!';
  const message = document.createElement('p'); message.textContent = 'You unlocked ' + award.title + '. ' + award.detail;
  const close = document.createElement('button'); close.type = 'button'; close.textContent = 'CLAIM YOUR MEDAL'; close.addEventListener('click', () => overlay.remove());
  panel.append(medal, heading, message, close); overlay.append(panel); document.body.append(overlay); close.focus();
}

function render(state, allowCelebration = false) {
  const host = document.getElementById('arena-medal-grid');
  if (!host) return;
  const stats = getStats(state);
  const unlocked = new Set(AWARDS.filter(award => award.test(stats)).map(award => award.id));
  host.replaceChildren(...AWARDS.map(award => medalCard(award, unlocked.has(award.id))));
  const count = document.getElementById('arena-medal-count');
  if (count) count.textContent = unlocked.size + ' / ' + AWARDS.length + ' MEDALS UNLOCKED';
  const streak = document.getElementById('arena-streak-count');
  if (streak) streak.textContent = String(streakLength(stats.days));
  if (allowCelebration) {
    const earned = AWARDS.find(award => unlocked.has(award.id) && !previousUnlocked.has(award.id));
    if (earned) celebrate(earned);
  }
  previousUnlocked = unlocked;
}

function snapshotKey(state) {
  const stats = getStats(state);
  return [stats.logs.length, stats.minutes, stats.completedTasks, stats.skillProgress.map(x => x.done + '/' + x.total).join(',')].join('|');
}

function handleState(state) {
  if (state.dailyLogsLoading) sawDailyLoad = true;
  const key = snapshotKey(state);
  const changed = key !== lastStateKey;
  lastStateKey = key;

  if (!state.session) {
    render(state, false);
    baselineReady = false;
    previousUnlocked = new Set();
    return;
  }

  if (!baselineReady && sawDailyLoad && !state.dailyLogsLoading) {
    render(state, false);
    baselineReady = true;
    return;
  }

  render(state, baselineReady && changed);
}

document.addEventListener('DOMContentLoaded', () => {
  handleState(appStore.getState());
  appStore.subscribe(handleState);
});
