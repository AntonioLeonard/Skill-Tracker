/* Interactive wrestler challenges. Challenge acceptance/completion is persisted in Supabase. */
import { appStore } from './modules/state.js';
import { getSupabaseClient } from './services/supabaseClient.js';

const CHALLENGES = {
  undertaker: {
    id: 'undertaker', name: 'THE UNDERTAKER', title: 'THE DEADMAN DISCIPLINE CHALLENGE',
    tagline: 'Rest is earned. Discipline is chosen.',
    description: 'Record learning sessions on 3 different calendar days within 7 days.',
    target: 3, unit: 'study days', reward: 'Deadman Discipline Medal', metric: 'days',
    icon: '☠', accent: 'undertaker'
  },
  cena: {
    id: 'cena', name: 'JOHN CENA', title: 'HUSTLE CHALLENGE',
    tagline: 'Never give up. Keep showing up.',
    description: 'Complete 5 genuine learning sessions within 7 days.',
    target: 5, unit: 'sessions', reward: 'Hustle Medal', metric: 'sessions',
    icon: 'U C', accent: 'cena'
  },
  roman: {
    id: 'roman', name: 'ROMAN REIGNS', title: 'TRIBAL CHIEF FOCUS CHALLENGE',
    tagline: 'Acknowledge your goals. Put in the hours.',
    description: 'Log 5 hours of learning within 7 days.',
    target: 300, unit: 'minutes', reward: 'Tribal Chief Medal', metric: 'minutes',
    icon: '☼', accent: 'roman'
  },
  cody: {
    id: 'cody', name: 'CODY RHODES', title: 'FINISH THE STORY CHALLENGE',
    tagline: 'The story is yours to finish.',
    description: 'Complete 10 planned learning tasks within 7 days.',
    target: 10, unit: 'completed tasks', reward: 'Finish the Story Medal', metric: 'tasks',
    icon: '★', accent: 'cody'
  }
};

let activeChallenge = null;
let challengeRows = {};
let busy = false;
let lastUserId = null;
let lastDataFingerprint = '';

const $ = (selector, root = document) => root.querySelector(selector);
const escapeHtml = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

function ensureDialog() {
  if ($('#wrestler-challenge-dialog')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'wrestler-challenge-dialog';
  dialog.className = 'wrestler-challenge-dialog';
  dialog.innerHTML = `
    <form method="dialog" class="wrestler-challenge-dialog__dismiss"><button class="wrestler-challenge-close" aria-label="Close challenge">×</button></form>
    <div id="wrestler-challenge-dialog-content"></div>`;
  document.body.append(dialog);
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
}

function userIdFromState(state) { return state.session?.user?.id || null; }

function rowsForUser(userId) {
  return Object.values(challengeRows).filter(row => row && row.user_id === userId);
}

function calculateProgress(challenge, run, state) {
  const accepted = Date.parse(run.accepted_at);
  const expires = Date.parse(run.ends_at);
  const logs = (state.dailyLogs || []).filter(log => {
    const created = Date.parse(log.created_at || log.updated_at || '');
    return Number.isFinite(created) && created >= accepted && created <= expires;
  });
  const tasks = (state.allTasks || []).filter(task => {
    const updated = Date.parse(task.updated_at || task.created_at || '');
    return task.status === 'Completed' && Number.isFinite(updated) && updated >= accepted && updated <= expires;
  });
  const studyDays = new Set(logs.map(log => log.log_date).filter(Boolean));
  const minutes = logs.reduce((sum, log) => sum + Math.max(0, Number(log.duration_minutes) || 0), 0);
  let value = 0;
  if (challenge.metric === 'days') value = studyDays.size;
  if (challenge.metric === 'sessions') value = logs.length;
  if (challenge.metric === 'minutes') value = minutes;
  if (challenge.metric === 'tasks') value = tasks.length;
  return { value, target: challenge.target, logs, tasks, minutes, studyDays, expires };
}

function progressLabel(challenge, progress) {
  if (challenge.metric === 'minutes') {
    const current = (progress.value / 60).toFixed(progress.value % 60 ? 1 : 0);
    return current + ' / 5 hours';
  }
  return Math.min(progress.value, challenge.target) + ' / ' + challenge.target + ' ' + challenge.unit;
}

function renderCardStatus() {
  const state = appStore.getState();
  const userId = userIdFromState(state);
  document.querySelectorAll('[data-challenge-id]').forEach(card => {
    const id = card.dataset.challengeId;
    const challenge = CHALLENGES[id];
    const row = challengeRows[id];
    let status = card.querySelector('.arena-roster-card__status');
    if (!status) {
      status = document.createElement('span');
      status.className = 'arena-roster-card__status';
      card.append(status);
    }
    if (!userId) status.textContent = 'SIGN IN TO ACCEPT';
    else if (!row) status.textContent = 'VIEW CHALLENGE ↗';
    else if (row.status === 'active') {
      const p = calculateProgress(challenge, row, state);
      status.textContent = 'IN PROGRESS · ' + Math.min(p.value, challenge.target) + '/' + challenge.target;
    } else if (row.status === 'completed') status.textContent = 'MEDAL EARNED ✓';
    else status.textContent = 'CHALLENGE EXPIRED · RETRY';
  });

  const tracker = $('#arena-active-challenge');
  if (!tracker) return;
  const activeRows = rowsForUser(userId).filter(row => row.status === 'active' || row.status === 'completed');
  if (!userId || !activeRows.length) {
    tracker.hidden = true;
    tracker.replaceChildren();
    return;
  }
  tracker.hidden = false;
  tracker.innerHTML = '<div class="arena-active-challenge__heading"><div><span class="arena-kicker">YOUR SIDE QUESTS</span><h4>Challenge tracker</h4><p>Live progress from your saved learning records.</p></div><span class="arena-unlocked-count">' + activeRows.length + ' ACTIVE / COMPLETED</span></div><div class="arena-active-challenge__grid"></div>';
  const grid = $('.arena-active-challenge__grid', tracker);
  activeRows.forEach(row => {
    const challenge = CHALLENGES[row.challenge_id];
    const progress = calculateProgress(challenge, row, state);
    const done = row.status === 'completed';
    const percent = Math.min(100, Math.round(progress.value / challenge.target * 100));
    const card = document.createElement('article');
    card.className = 'arena-sidequest-card' + (done ? ' is-completed' : '');
    card.innerHTML = '<div class="arena-sidequest-card__top"><strong>' + escapeHtml(challenge.name) + '</strong><span>' + (done ? 'MEDAL EARNED ✓' : percent + '%') + '</span></div><h5>' + escapeHtml(challenge.title) + '</h5><div class="wrestler-challenge-progress__track"><span style="width:' + percent + '%"></span></div><div class="wrestler-challenge-progress__meta"><span>' + escapeHtml(progressLabel(challenge, progress)) + '</span><span>' + (done ? 'Completed' : 'Ends ' + new Date(row.ends_at).toLocaleDateString()) + '</span></div><button type="button" class="arena-sidequest-card__open" data-open-challenge="' + challenge.id + '">OPEN CHALLENGE ↗</button>';
    grid.append(card);
  });
}

function renderChallengeDialog(challenge, run = null) {
  ensureDialog();
  const content = $('#wrestler-challenge-dialog-content');
  const state = appStore.getState();
  const userId = userIdFromState(state);
  const progress = run ? calculateProgress(challenge, run, state) : null;
  const now = Date.now();
  const isExpired = run && run.status === 'active' && now > Date.parse(run.ends_at);
  const currentStatus = isExpired ? 'expired' : run?.status;
  const percent = progress ? Math.min(100, Math.round(progress.value / challenge.target * 100)) : 0;
  let action = '';
  if (!userId) {
    action = '<p class="wrestler-challenge-hint">Sign in to accept and save your challenge progress.</p>';
  } else if (!run || currentStatus === 'expired') {
    action = '<button type="button" class="arena-action arena-action--gold wrestler-challenge-accept" data-accept-challenge="' + challenge.id + '">ACCEPT CHALLENGE ↗</button>';
  } else if (currentStatus === 'active') {
    action = '<span class="wrestler-challenge-active-label">CHALLENGE ACCEPTED · KEEP GOING</span>';
  } else {
    action = '<span class="wrestler-challenge-active-label">MEDAL EARNED · CHALLENGE COMPLETE</span>';
  }

  const dateText = run ? new Date(run.ends_at).toLocaleString(undefined, {dateStyle:'medium',timeStyle:'short'}) : '';
  content.innerHTML = `
    <div class="wrestler-challenge-panel wrestler-challenge-panel--${challenge.accent}">
      <span class="arena-kicker">YOUR CORNER · 7-DAY SIDE QUEST</span>
      <div class="wrestler-challenge-hero-icon" aria-hidden="true">${challenge.icon}</div>
      <p class="wrestler-challenge-name">${challenge.name}</p>
      <h2>${challenge.title}</h2>
      <p class="wrestler-challenge-tagline">${challenge.tagline}</p>
      <p class="wrestler-challenge-description">${challenge.description}</p>
      <div class="wrestler-challenge-reward"><span>REWARD</span><strong>🏅 ${challenge.reward}</strong></div>
      ${run ? `
        <div class="wrestler-challenge-progress">
          <div class="wrestler-challenge-progress__labels"><strong>YOUR PROGRESS</strong><strong>${progressLabel(challenge, progress)}</strong></div>
          <div class="wrestler-challenge-progress__track"><span style="width:${percent}%"></span></div>
          <div class="wrestler-challenge-progress__meta"><span>${percent}% complete</span><span>${currentStatus === 'completed' ? 'Completed' : currentStatus === 'expired' ? 'Time expired' : 'Ends ' + dateText}</span></div>
        </div>` : `
        <div class="wrestler-challenge-rules"><strong>THE RULES</strong><span>• The 7-day timer starts when you accept.</span><span>• Only new learning records after acceptance count.</span><span>• Progress is based on your saved Skill Tracker records.</span></div>`}
      ${action}
    </div>`;
  const dialog = $('#wrestler-challenge-dialog');
  if (!dialog.open) dialog.showModal();
}

async function loadChallengeRows(userId) {
  const client = getSupabaseClient();
  if (!client || !userId) return;
  const { data, error } = await client.from('wrestler_challenge_runs')
    .select('id,user_id,challenge_id,accepted_at,ends_at,completed_at,status')
    .eq('user_id', userId)
    .order('accepted_at', { ascending: false });
  if (error) {
    console.error('Unable to load wrestler challenges:', error);
    showToast('Challenge tracker could not load. Please refresh and try again.');
    return;
  }
  challengeRows = {};
  for (const row of data || []) {
    if (!challengeRows[row.challenge_id]) challengeRows[row.challenge_id] = row;
  }
  lastDataFingerprint = '';
  await refreshProgress();
  renderCardStatus();
}

function showToast(message) {
  let toast = $('#wrestler-challenge-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'wrestler-challenge-toast';
    toast.className = 'wrestler-challenge-toast';
    toast.setAttribute('role','status');
    document.body.append(toast);
  }
  toast.textContent = message;
  toast.hidden = false;
}

async function acceptChallenge(id) {
  const challenge = CHALLENGES[id];
  const state = appStore.getState();
  const userId = userIdFromState(state);
  const client = getSupabaseClient();
  if (!challenge || !userId || !client || busy) return;
  busy = true;
  const button = $('[data-accept-challenge]');
  if (button) { button.disabled = true; button.textContent = 'ACCEPTING...'; }
  const accepted = new Date();
  const ends = new Date(accepted.getTime() + 7 * 24 * 60 * 60 * 1000);
  const { data, error } = await client.from('wrestler_challenge_runs').insert({
    user_id: userId, challenge_id: id, accepted_at: accepted.toISOString(),
    ends_at: ends.toISOString(), status: 'active'
  }).select('id,user_id,challenge_id,accepted_at,ends_at,completed_at,status').single();
  busy = false;
  if (error) {
    console.error('Could not accept challenge:', error);
    showToast(error.code === '23505' ? 'This challenge is already active.' : 'Could not accept this challenge. Please try again.');
    if (button) { button.disabled = false; button.textContent = 'ACCEPT CHALLENGE ↗'; }
    return;
  }
  challengeRows[id] = data;
  renderChallengeDialog(challenge, data);
  renderCardStatus();
  showToast(challenge.name + ' challenge accepted. Your 7-day timer has started!');
}

async function refreshProgress() {
  const state = appStore.getState();
  const userId = userIdFromState(state);
  if (!userId || state.dailyLogsLoading) return;
  for (const challenge of Object.values(CHALLENGES)) {
    const run = challengeRows[challenge.id];
    if (!run || run.status !== 'active') continue;
    const progress = calculateProgress(challenge, run, state);
    const expired = Date.now() > Date.parse(run.ends_at);
    const completed = progress.value >= challenge.target;
    if (!expired && !completed) continue;
    const status = completed ? 'completed' : 'expired';
    const client = getSupabaseClient();
    const { data, error } = await client.from('wrestler_challenge_runs')
      .update({ status, completed_at: completed ? new Date().toISOString() : null })
      .eq('id', run.id).eq('user_id', userId)
      .select('id,user_id,challenge_id,accepted_at,ends_at,completed_at,status').single();
    if (error) {
      console.error('Could not save challenge result:', error);
      continue;
    }
    challengeRows[challenge.id] = data;
    if (completed) {
      showToast('CHAMPION MOMENT! You earned the ' + challenge.reward + '.');
      if (activeChallenge === challenge.id) renderChallengeDialog(challenge, data);
    }
  }
  renderCardStatus();
  if (activeChallenge) renderChallengeDialog(CHALLENGES[activeChallenge], challengeRows[activeChallenge] || null);
}

function onStoreChange(state) {
  const userId = userIdFromState(state);
  if (!userId) {
    lastUserId = null;
    challengeRows = {};
    renderCardStatus();
    return;
  }
  if (lastUserId !== userId) {
    lastUserId = userId;
    challengeRows = {};
    loadChallengeRows(userId);
    return;
  }
  const fingerprint = [
    (state.dailyLogs || []).map(x => x.id + ':' + x.created_at + ':' + x.duration_minutes).join(','),
    (state.allTasks || []).map(x => x.id + ':' + x.status + ':' + x.updated_at).join(',')
  ].join('|');
  if (fingerprint !== lastDataFingerprint) {
    lastDataFingerprint = fingerprint;
  }
  if (!state.dailyLogsLoading) refreshProgress();
}

document.addEventListener('DOMContentLoaded', () => {
  ensureDialog();
  document.addEventListener('click', async event => {
    const card = event.target.closest('[data-challenge-id]');
    if (card) {
      const id = card.dataset.challengeId;
      activeChallenge = id;
      await refreshProgress();
      renderChallengeDialog(CHALLENGES[id], challengeRows[id] || null);
      return;
    }
    const open = event.target.closest('[data-open-challenge]');
    if (open) {
      activeChallenge = open.dataset.openChallenge;
      await refreshProgress();
      renderChallengeDialog(CHALLENGES[activeChallenge], challengeRows[activeChallenge] || null);
      return;
    }
    const accept = event.target.closest('[data-accept-challenge]');
    if (accept) acceptChallenge(accept.dataset.acceptChallenge);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') activeChallenge = null;
  });
  appStore.subscribe(onStoreChange);
  onStoreChange(appStore.getState());
});
