'use strict';
const $ = id => document.getElementById(id);
const ROLE_META = {
  merlin: ['梅林', 'good'], percival: ['派西维尔', 'good'], loyal: ['忠臣', 'good'], lancelotBlue: ['兰斯洛特（蓝）', 'good'],
  assassin: ['刺客', 'evil'], morgana: ['莫甘娜', 'evil'], mordred: ['莫德雷德', 'evil'], oberon: ['奥伯伦', 'evil'],
  minion: ['爪牙', 'evil'], lancelotRed: ['兰斯洛特（红）', 'evil'],
};
const AVATARS = ['🦁', '🐺', '🦅', '🐻', '🦊', '🐴', '🦉', '🐗', '🦌', '🐯', '🦄', '🐲', '🦇', '🐍'];
const EMOTES = ['🤔', '👍', '👎', '🔥', '😱', '🗡️', '🛡️', '👑', '🤫', '😂'];
let ws = null, state = null, myAvatar = AVATARS[0], selectedTeam = new Set(), identityShown = false;
let lastPhase = null, lastQuestResults = 0, countdownTimer = null, welcomed = false;

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); setTimeout(() => t.classList.add('hidden'), 3200); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ---------- 连接 ---------- */
function connect(onOpen) {
  if (ws && ws.readyState <= 1) { if (ws.readyState === 1) onOpen(); else ws.addEventListener('open', onOpen, { once: true }); return; }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.addEventListener('open', onOpen);
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'joined') {
      localStorage.setItem('avalon-session', JSON.stringify({ code: msg.code, playerId: msg.playerId, token: msg.token }));
      $('view-home').classList.add('hidden'); $('view-room').classList.remove('hidden'); $('btn-leave').classList.remove('hidden');
      if (!welcomed) { welcomed = true; AvalonAudio.narrate('welcome'); }
      toast(msg.reconnected ? '已重连回房间' : msg.spectator ? '已进入观战' : '已进入房间');
    } else if (msg.type === 'state') {
      const prev = state; state = msg.state; render(prev);
    } else if (msg.type === 'error') {
      $('home-error').textContent = msg.error; toast(msg.error);
    } else if (msg.type === 'left') {
      localStorage.removeItem('avalon-session');
      location.reload();
    }
  });
  ws.addEventListener('close', () => {
    // 自动重连（断线恢复座位/身份/阶段）
    const s = JSON.parse(localStorage.getItem('avalon-session') || 'null');
    if (s && s.playerId) setTimeout(() => connect(() => send({ type: 'join', code: s.code, playerId: s.playerId, token: s.token })), 1500);
  });
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function act(action) { AvalonAudio.sfx('click'); send({ type: 'action', action }); }

/* ---------- 入口 ---------- */
AVATARS.forEach((a, i) => {
  const b = document.createElement('button'); b.textContent = a;
  if (i === 0) b.classList.add('sel');
  b.onclick = () => { myAvatar = a; document.querySelectorAll('#avatar-picker button').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); AvalonAudio.ensure(); AvalonAudio.sfx('click'); };
  $('avatar-picker').appendChild(b);
});
$('inp-name').value = localStorage.getItem('avalon-name') || '';
const urlCode = new URLSearchParams(location.search).get('room');
if (urlCode) $('inp-code').value = urlCode;
function myName() {
  const n = $('inp-name').value.trim() || '骑士' + Math.floor(Math.random() * 90 + 10);
  localStorage.setItem('avalon-name', n); return n;
}
$('btn-create').onclick = () => { AvalonAudio.ensure(); connect(() => send({ type: 'create', name: myName(), avatar: myAvatar })); };
$('btn-join').onclick = () => { AvalonAudio.ensure(); connect(() => send({ type: 'join', code: $('inp-code').value.trim(), name: myName(), avatar: myAvatar })); };
$('btn-spectate').onclick = () => { AvalonAudio.ensure(); connect(() => send({ type: 'join', code: $('inp-code').value.trim(), name: myName(), spectate: true })); };
$('btn-leave').onclick = () => send({ type: 'leave' });
$('btn-copy').onclick = async () => {
  const link = `${location.origin}/?room=${state.code}`;
  const text = `来一局阿瓦隆！5～12人，点链接填昵称、输房间号 ${state.code} 就能进，有音乐音效和旁白，不用下载：${link}`;
  try { await navigator.clipboard.writeText(text); toast('邀请已复制，发给朋友吧'); } catch { prompt('复制邀请发给朋友：', text); }
};
$('btn-rules').onclick = () => $('rules-modal').classList.remove('hidden');
$('rules-table').innerHTML = '<tr><th>人数</th><th>好/坏</th><th>五次任务人数</th></tr>' +
  [[5, '3/2', '2·3·2·3·3'], [6, '4/2', '2·3·4·3·4'], [7, '4/3', '2·3·3·4*·4'], [8, '5/3', '3·4·4·5*·5'],
   [9, '6/3', '3·4·4·5*·5'], [10, '6/4', '3·4·4·5*·5'], [11, '7/4', '3·4·5·6·6'], [12, '7/5', '3·4·5·6·6']]
    .map(r => `<tr><td>${r[0]}人</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('') +
  '<tr><td colspan="3">* 第4个任务需2张失败牌才算失败（7人以上）</td></tr>';

/* ---------- 声音面板 ---------- */
$('btn-audio').onclick = () => { AvalonAudio.ensure(); $('audio-panel').classList.toggle('hidden'); };
for (const kind of ['music', 'sfx', 'voice']) {
  const el = $('vol-' + kind);
  el.value = Math.round((AvalonAudio.vols[kind] ?? 0.5) * 100);
  el.oninput = () => AvalonAudio.setVol(kind, el.value / 100);
}
$('btn-mute').onclick = e => { e.target.textContent = AvalonAudio.toggleMute() ? '取消静音' : '一键静音'; };
document.addEventListener('pointerdown', () => AvalonAudio.ensure(), { once: true });

/* ---------- 聊天 ---------- */
EMOTES.forEach(e => {
  const b = document.createElement('button'); b.textContent = e;
  b.onclick = () => send({ type: 'chat', text: e, emote: true });
  $('emotes').appendChild(b);
});
function sendChat() { const v = $('inp-chat').value.trim(); if (v) { send({ type: 'chat', text: v }); $('inp-chat').value = ''; } }
$('btn-chat').onclick = sendChat;
$('inp-chat').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });

/* ---------- 渲染 ---------- */
function phaseText() {
  const g = state.game;
  if (!g) return `等待玩家（${state.players.length}/${state.config.targetPlayers}）`;
  const map = {
    night: '🌙 夜晚：查看身份与夜晚信息', propose: `👑 队长组队（第${g.questIndex + 1}个任务，选${g.questSize}人）`,
    discuss: '💬 讨论阶段', vote: '🗳️ 投票中（秘密投票）', voteReveal: '🗳️ 亮票！',
    quest: '⚔️ 任务执行中（秘密出牌）', questReveal: '⚔️ 任务揭晓！',
    lady: '🧚 湖上夫人查验', assassination: '🗡️ 刺客刺杀梅林！',
    ended: g.winner === 'good' ? '🏆 好人获胜' : '💀 坏人获胜',
  };
  return map[g.phase] || g.phase;
}
function onPhaseChange(prev) {
  const g = state.game; if (!g) { AvalonAudio.setMood('lobby'); return; }
  const phase = g.phase;
  if (phase === lastPhase && g.questResults.length === lastQuestResults) return;
  const prevPhase = lastPhase;
  lastPhase = phase; lastQuestResults = g.questResults.length;
  const moods = { night: 'night', propose: 'discuss', discuss: 'discuss', vote: 'quest', voteReveal: 'discuss', quest: 'quest', questReveal: 'discuss', lady: 'night', assassination: 'assassin', ended: 'ended' };
  AvalonAudio.setMood(moods[phase] || 'lobby');
  if (phase === 'night' && prevPhase !== 'night') { AvalonAudio.narrate('game_start'); AvalonAudio.narrate('night'); identityShown = true; }
  else if (phase === 'propose' && prevPhase === 'night') { AvalonAudio.narrate('night_end'); AvalonAudio.narrate('propose'); identityShown = false; }
  else if (phase === 'propose') AvalonAudio.narrate('propose');
  else if (phase === 'discuss') AvalonAudio.narrate('discuss');
  else if (phase === 'vote') AvalonAudio.narrate('vote');
  else if (phase === 'voteReveal') {
    if (g.voteReveal.passed) { AvalonAudio.sfx('votePass'); AvalonAudio.narrate('vote_pass'); }
    else { AvalonAudio.sfx('voteFail'); AvalonAudio.narrate('vote_fail'); }
  } else if (phase === 'quest') { AvalonAudio.sfx('horn'); AvalonAudio.narrate('quest'); }
  else if (phase === 'questReveal') {
    if (g.questReveal.success) { AvalonAudio.sfx('questSuccess'); AvalonAudio.narrate('quest_success'); }
    else { AvalonAudio.sfx('questFail'); AvalonAudio.narrate('quest_fail'); }
  } else if (phase === 'lady') { AvalonAudio.sfx('lady'); AvalonAudio.narrate('lady'); }
  else if (phase === 'assassination') { AvalonAudio.sfx('heartbeat'); AvalonAudio.sfx('dagger'); AvalonAudio.narrate('assassin'); }
  else if (phase === 'ended') {
    const iWon = g.yourAlignment && g.yourAlignment === g.winner;
    AvalonAudio.sfx(iWon || !g.yourAlignment ? 'win' : 'lose');
    if (g.winReason.includes('五次')) AvalonAudio.narrate('evil_win_reject');
    else if (g.winReason.includes('刺中')) AvalonAudio.narrate('assassin_hit');
    else AvalonAudio.narrate(g.winner === 'good' ? 'good_win' : 'evil_win');
  }
  // 兰斯洛特转换播报
  if (prev && prev.game && g.switchRevealed.length > prev.game.switchRevealed.length) {
    AvalonAudio.narrate(g.switchRevealed[g.switchRevealed.length - 1] ? 'switch' : 'no_switch');
  }
}
function render(prev) {
  if (!state) return;
  onPhaseChange(prev);
  $('room-code').textContent = state.code;
  $('phase-banner').textContent = phaseText();
  renderQuestTrack(); renderSeats(); renderCenter(); renderActions(); renderIdentity(); renderConfig(); renderLogChat();
  startCountdown();
}
function renderQuestTrack() {
  const g = state.game;
  const sizes = g ? g.questSizes : [3, 4, 4, 5, 5];
  $('quest-track').innerHTML = sizes.map((s, i) => {
    const r = g && g.questResults[i];
    const cls = r || (g && g.questIndex === i && g.phase !== 'ended' ? 'cur' : '');
    const label = r === 'success' ? '✅ 成功' : r === 'fail' ? '❌ 失败' : `任务${i + 1} · ${s}人${i === 3 && state.players.length >= 7 ? ' *' : ''}`;
    return `<div class="quest ${cls}">${label}</div>`;
  }).join('') + (g ? `<div class="quest">否决 ${g.rejects}/5</div>` : '');
}
function seatClickable(p) {
  const g = state.game; if (!g || !state.youId) return false;
  if (g.phase === 'propose' && g.leaderId === state.youId) return true;
  if (g.phase === 'lady' && g.ladyHolder === state.youId && p.id !== state.youId) return true;
  if (g.phase === 'assassination' && g.yourRole === 'assassin' && p.id !== state.youId) return true;
  return false;
}
function renderSeats() {
  const g = state.game;
  const n = state.players.length;
  const meIdx = Math.max(0, state.players.findIndex(p => p.id === state.youId));
  $('seats').innerHTML = state.players.map((p, i) => {
    const angle = ((i - meIdx) / Math.max(n, 1)) * Math.PI * 2 + Math.PI / 2;
    const x = 50 + 42 * Math.cos(angle), y = 50 + 42 * Math.sin(angle);
    const tags = [];
    if (p.isHost) tags.push('房主');
    if (p.isLeader && g && g.phase !== 'ended') tags.push('👑队长');
    if (p.inProposal && g && g.phase !== 'ended') tags.push('🛡️队员');
    if (p.isLady && g) tags.push('🧚夫人');
    if (!g) tags.push(p.ready ? '✅已准备' : '未准备');
    if (g && g.phase === 'vote') tags.push(p.hasVoted ? '已投票' : '投票中…');
    if (g && g.phase === 'quest' && p.inProposal) tags.push(p.hasQuestCard ? '已出牌' : '出牌中…');
    if (g && g.voteReveal && (g.phase === 'voteReveal' || g.phase === 'ended')) {
      const v = g.voteReveal.votes[p.id];
      if (v !== undefined) tags.push(v ? '<span class="vote-yes">👍赞成</span>' : '<span class="vote-no">👎反对</span>');
    }
    if (p.role && g && g.phase === 'ended') tags.push(`${ROLE_META[p.role][0]}`);
    if (p.bot) tags.push('🤖');
    if (!p.connected && !p.bot) tags.push('📴掉线');
    const sel = selectedTeam.has(p.id) ? 'selected' : '';
    return `<div class="seat ${p.id === state.youId ? 'me' : ''} ${p.isLeader ? 'leader' : ''} ${sel} ${!p.connected && !p.bot ? 'offline' : ''} ${seatClickable(p) ? 'clickable' : ''}"
      style="left:${x}%;top:${y}%" data-pid="${p.id}">
      <div class="ava">${p.avatar}</div><div class="nm">${p.seat}. ${esc(p.name)}</div>
      <div class="tags">${tags.join(' ')}</div></div>`;
  }).join('');
  document.querySelectorAll('.seat.clickable').forEach(el => {
    el.onclick = () => onSeatClick(el.dataset.pid);
  });
}
function onSeatClick(pid) {
  const g = state.game;
  AvalonAudio.sfx('flip');
  if (g.phase === 'propose') {
    selectedTeam.has(pid) ? selectedTeam.delete(pid) : selectedTeam.add(pid);
    renderSeats(); renderActions();
  } else if (g.phase === 'lady') {
    if (confirm('查验这名玩家的阵营？')) act({ type: 'ladyCheck', target: pid });
  } else if (g.phase === 'assassination') {
    const p = state.players.find(x => x.id === pid);
    if (confirm(`确定刺杀「${p.name}」？他是梅林坏人就翻盘，刺错好人获胜。`)) act({ type: 'assassinate', target: pid });
  }
}
function renderCenter() {
  const g = state.game;
  let html = '⚔️<br>阿瓦隆';
  if (g) {
    if (g.phase === 'voteReveal') html = g.voteReveal.passed ? `✅ 投票通过<br>${g.voteReveal.approve} 赞成` : `❌ 投票否决<br>${g.voteReveal.approve} 赞成`;
    else if (g.phase === 'questReveal') html = g.questReveal.success ? `✅ 任务成功<br>${g.questReveal.fails} 张失败牌` : `❌ 任务失败<br>${g.questReveal.fails} 张失败牌`;
    else if (g.phase === 'ended') html = (g.winner === 'good' ? '🏆 好人获胜' : '💀 坏人获胜') + `<br><small>${esc(g.winReason)}</small>`;
    else if (g.phase === 'discuss' && g.phaseEndsAt) html = `💬 讨论中<br><span id="countdown"></span>`;
    else html = `第${g.questIndex + 1}个任务<br>${g.questSize} 人出征`;
  } else {
    html = `等待开局<br>${state.players.length} 人已入座`;
  }
  $('table-center').innerHTML = html;
}
function startCountdown() {
  clearInterval(countdownTimer);
  const g = state.game;
  if (!g || g.phase !== 'discuss' || !g.phaseEndsAt) return;
  let warned = false;
  countdownTimer = setInterval(() => {
    const left = Math.max(0, Math.round((g.phaseEndsAt - Date.now()) / 1000));
    const el = $('countdown');
    if (el) el.textContent = `⏱ ${left} 秒`;
    if (left <= 10 && left > 0) AvalonAudio.sfx('tick');
    if (left === 10 && !warned) { warned = true; AvalonAudio.narrate('countdown'); }
    if (left <= 0) clearInterval(countdownTimer);
  }, 1000);
}
function renderActions() {
  const bar = $('action-bar');
  const g = state.game;
  const me = state.players.find(p => p.id === state.youId);
  const isHost = state.hostId === state.youId;
  if (!state.youId) { bar.innerHTML = '<span>👀 观战中</span>'; return; }
  if (!g) {
    bar.innerHTML = `
      <button id="a-ready" class="${me.ready ? 'ghost' : 'primary'}">${me.ready ? '取消准备' : '✅ 准备'}</button>
      ${isHost ? '<button id="a-bot">🤖 加机器人</button><button id="a-fill">🤖 补满机器人</button>' : ''}
      ${isHost ? `<button id="a-start" class="primary" ${state.configErrors.length ? 'disabled' : ''}>⚔️ 开始游戏</button>` : '<span>等房主开始…</span>'}
      ${state.configErrors.length ? `<div class="error">${esc(state.configErrors[0])}</div>` : ''}`;
    $('a-ready').onclick = () => act({ type: 'ready', ready: !me.ready });
    if (isHost) {
      $('a-bot').onclick = () => send({ type: 'addBot' });
      $('a-fill').onclick = () => send({ type: 'fillBots' });
      $('a-start').onclick = () => { selectedTeam.clear(); act({ type: 'start' }); };
    }
    return;
  }
  const leaderName = state.players.find(p => p.id === g.leaderId)?.name || '';
  let html = '';
  switch (g.phase) {
    case 'night':
      html = `<button id="a-ack" class="primary">我看清身份了 ✅</button><span>${state.players.filter(p => p.nightAcked).length}/${state.players.length} 已确认</span>`;
      break;
    case 'propose':
      html = g.leaderId === state.youId
        ? `<span>点座位选 ${g.questSize} 人（已选 ${selectedTeam.size}）</span><button id="a-propose" class="primary" ${selectedTeam.size === g.questSize ? '' : 'disabled'}>提交队伍</button>`
        : `<span>等队长「${esc(leaderName)}」组队…</span>`;
      break;
    case 'discuss':
      html = `<span>队伍：${g.proposal.map(id => esc(state.players.find(p => p.id === id)?.name)).join('、')}</span>` +
        (g.leaderId === state.youId || isHost ? '<button id="a-vote-start" class="primary">结束讨论，开始投票</button>' : '');
      break;
    case 'vote': {
      const voted = state.players.find(p => p.id === state.youId)?.hasVoted;
      html = voted ? '<span>已投票，等其他人…</span>'
        : '<button id="a-yes" class="primary">👍 赞成</button><button id="a-no" class="danger">👎 反对</button>';
      break;
    }
    case 'voteReveal': case 'questReveal':
      html = '<button id="a-continue" class="primary">继续 ▶</button>';
      break;
    case 'quest': {
      const inTeam = g.proposal.includes(state.youId);
      const done = state.players.find(p => p.id === state.youId)?.hasQuestCard;
      html = !inTeam ? '<span>队员执行任务中…</span>' : done ? '<span>已出牌，等其他队员…</span>'
        : `<button id="a-success" class="primary">✅ 成功牌</button>${g.canFail ? '<button id="a-fail" class="danger">❌ 失败牌</button>' : ''}`;
      break;
    }
    case 'lady':
      html = g.ladyHolder === state.youId ? '<span>🧚 点一名玩家查验他的阵营</span>' : '<span>湖上夫人查验中…</span>';
      break;
    case 'assassination':
      html = g.yourRole === 'assassin' ? '<span>🗡️ 点一名玩家刺杀，猜中梅林就翻盘！</span>' : '<span>刺客正在寻找梅林…</span>';
      break;
    case 'ended':
      html = `<span>${esc(g.winReason)}</span>` + (isHost ? '<button id="a-rematch" class="primary">🔁 再来一局</button>' : '');
      break;
  }
  if (isHost && g.phase !== 'ended') html += '<button id="a-force" class="ghost small">强制推进</button><button id="a-abort" class="ghost small">中止本局</button>';
  bar.innerHTML = html;
  const bind = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  bind('a-ack', () => act({ type: 'nightAck' }));
  bind('a-propose', () => { act({ type: 'propose', team: [...selectedTeam] }); selectedTeam.clear(); });
  bind('a-vote-start', () => act({ type: 'startVote' }));
  bind('a-yes', () => act({ type: 'vote', approve: true }));
  bind('a-no', () => act({ type: 'vote', approve: false }));
  bind('a-continue', () => act({ type: 'continue' }));
  bind('a-success', () => act({ type: 'questCard', success: true }));
  bind('a-fail', () => act({ type: 'questCard', success: false }));
  bind('a-rematch', () => { AvalonAudio.narrate('rematch'); act({ type: 'rematch' }); });
  bind('a-force', () => act({ type: 'forceAdvance' }));
  bind('a-abort', () => { if (confirm('中止本局回到大厅？')) act({ type: 'abort' }); });
}
function renderIdentity() {
  const box = $('identity-card');
  const g = state.game;
  if (!g || !g.yourRole) { box.innerHTML = ''; return; }
  const [name, side] = ROLE_META[g.yourRole];
  const align = g.yourAlignment === 'good' ? '好人阵营' : '坏人阵营';
  const sees = g.nightInfo && g.nightInfo.sees.length
    ? `<div>你看到：${g.nightInfo.sees.map(s => `${esc(s.name)}（${esc(s.label)}）`).join('、')}</div>` : '';
  const note = g.nightInfo ? `<div style="color:var(--muted)">${esc(g.nightInfo.note)}</div>` : '';
  const lady = g.privateInfo && g.privateInfo.ladyResult
    ? `<div>🧚 查验结果：「${esc(g.privateInfo.ladyResult.targetName)}」是${g.privateInfo.ladyResult.alignment === 'good' ? '好人' : '坏人'}</div>` : '';
  box.innerHTML = `<div class="idcard ${side}">
    ${identityShown
      ? `<div class="role">${name}</div><div>${align}</div>${sees}${note}${lady}
         <button class="ghost small" id="id-hide">藏起身份</button>`
      : `<div>🃏 我的身份（点开查看，别让别人看到）</div><button class="primary" id="id-show">查看身份</button>${lady}`}
  </div>`;
  const show = $('id-show'), hide = $('id-hide');
  if (show) show.onclick = () => { identityShown = true; AvalonAudio.sfx('flip'); renderIdentity(); };
  if (hide) hide.onclick = () => { identityShown = false; renderIdentity(); };
}
function renderConfig() {
  const panel = $('config-panel');
  const isHost = state.hostId === state.youId;
  if (state.game && state.game.phase !== 'ended') { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  const c = state.config;
  const roleRows = Object.entries(ROLE_META).map(([role, [name, side]]) => `
    <div class="role-row"><span style="color:${side === 'good' ? 'var(--good)' : 'var(--evil)'}">${name}</span>
    <span class="ctl">${isHost ? `<button data-role="${role}" data-d="-1">−</button>` : ''}<b>${c.roleCounts[role] || 0}</b>${isHost ? `<button data-role="${role}" data-d="1">+</button>` : ''}</span></div>`).join('');
  const designated = c.assignMode === 'designated' && isHost ? `
    <h4>指定身份（房主分配）</h4>` + state.players.map(p => `
    <div class="role-row"><span>${p.avatar} ${esc(p.name)}</span>
      <select data-designate="${p.id}" style="width:150px">
        <option value="">未指定</option>
        ${Object.entries(ROLE_META).map(([r, [n]]) => `<option value="${r}" ${c.designated[p.id] === r ? 'selected' : ''}>${n}</option>`).join('')}
      </select></div>`).join('') : '';
  panel.innerHTML = `<h3>房间设置 ${isHost ? '（房主可改）' : ''}</h3>
    <div class="cfg-grid">
      <label>目标人数<select id="cfg-target" ${isHost ? '' : 'disabled'}>
        ${[5, 6, 7, 8, 9, 10, 11, 12].map(n => `<option ${c.targetPlayers === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>讨论秒数<select id="cfg-discuss" ${isHost ? '' : 'disabled'}>
        ${[0, 60, 90, 120, 180].map(n => `<option value="${n}" ${c.discussionSec === n ? 'selected' : ''}>${n === 0 ? '不限时' : n + '秒'}</option>`).join('')}</select></label>
      <label>发牌方式<select id="cfg-assign" ${isHost ? '' : 'disabled'}>
        <option value="random" ${c.assignMode === 'random' ? 'selected' : ''}>随机发牌</option>
        <option value="designated" ${c.assignMode === 'designated' ? 'selected' : ''}>房主指定身份</option></select></label>
      <label>兰斯洛特<select id="cfg-lancelot" ${isHost ? '' : 'disabled'}>
        <option value="fixed" ${c.lancelotMode === 'fixed' ? 'selected' : ''}>固定阵营</option>
        <option value="switch" ${c.lancelotMode === 'switch' ? 'selected' : ''}>忠诚牌转换</option></select></label>
    </div>
    <label><input type="checkbox" id="cfg-lady" ${c.lady ? 'checked' : ''} ${isHost ? '' : 'disabled'} style="width:auto"> 开启湖上夫人</label>
    <h4>角色池 ${c.customRoles ? '（已自选）' : '（默认配置，点 +/− 自选）'}</h4>
    ${roleRows}
    ${isHost && c.customRoles ? '<button id="cfg-reset" class="ghost small">恢复默认角色池</button>' : ''}
    ${designated}
    ${state.configErrors.length ? `<p class="error">${state.configErrors.map(esc).join('<br>')}</p>` : '<p style="color:#7ee2a0">配置合法，可以开始</p>'}`;
  if (!isHost) return;
  const sendCfg = patch => act({ type: 'config', config: patch });
  $('cfg-target').onchange = e => sendCfg({ targetPlayers: Number(e.target.value) });
  $('cfg-discuss').onchange = e => sendCfg({ discussionSec: Number(e.target.value) });
  $('cfg-assign').onchange = e => sendCfg({ assignMode: e.target.value });
  $('cfg-lancelot').onchange = e => sendCfg({ lancelotMode: e.target.value });
  $('cfg-lady').onchange = e => sendCfg({ lady: e.target.checked });
  panel.querySelectorAll('[data-role]').forEach(b => {
    b.onclick = () => {
      const counts = { ...state.config.roleCounts };
      counts[b.dataset.role] = Math.max(0, (counts[b.dataset.role] || 0) + Number(b.dataset.d));
      sendCfg({ roleCounts: counts });
    };
  });
  const reset = $('cfg-reset');
  if (reset) reset.onclick = () => sendCfg({ customRoles: false });
  panel.querySelectorAll('[data-designate]').forEach(sel => {
    sel.onchange = () => {
      const d = { ...state.config.designated };
      if (sel.value) d[sel.dataset.designate] = sel.value; else delete d[sel.dataset.designate];
      sendCfg({ designated: d });
    };
  });
}
function renderLogChat() {
  const g = state.game;
  $('log').innerHTML = g ? g.log.map(l => `<div>${esc(l.text)}</div>`).join('') : '<div>等房主开始游戏。把房间号发给朋友，或加机器人补位。</div>';
  $('log').scrollTop = $('log').scrollHeight;
  $('chat').innerHTML = state.chat.map(m => `<div>${m.avatar} <b>${esc(m.from)}</b>：${esc(m.text)}</div>`).join('');
  $('chat').scrollTop = $('chat').scrollHeight;
}
/* 刷新页面自动重连 */
(function restore() {
  const s = JSON.parse(localStorage.getItem('avalon-session') || 'null');
  if (s && s.code && s.playerId) {
    connect(() => send({ type: 'join', code: s.code, playerId: s.playerId, token: s.token }));
  }
})();
