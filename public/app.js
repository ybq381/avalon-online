'use strict';
const $ = id => document.getElementById(id);
const ROLE_META = {
  merlin: ['梅林', 'good'], percival: ['派西维尔', 'good'], arthur: ['亚瑟', 'good'], loyal: ['忠臣', 'good'], lancelotBlue: ['兰斯洛特（蓝）', 'good'],
  assassin: ['刺客', 'evil'], morgana: ['莫甘娜', 'evil'], mordred: ['莫德雷德', 'evil'], oberon: ['奥伯伦', 'evil'],
  minion: ['爪牙', 'evil'], lancelotRed: ['兰斯洛特（红）', 'evil'],
};
const AVATARS = ['🦁', '🐺', '🦅', '🐻', '🦊', '🐴', '🦉', '🐗', '🦌', '🐯', '🦄', '🐲', '🦇', '🐍'];
const ROLE_DESC = {
  merlin: '知道所有坏人（莫德雷德除外），但不能暴露自己。',
  percival: '看得到梅林和莫甘娜，但分不清谁是谁。',
  arthur: '夜晚只能看见莫德雷德是谁，其他人看不见；刺客刺中梅林或亚瑟，坏人翻盘。',
  loyal: '没有特殊信息，靠推理帮助好人。',
  lancelotBlue: '初始好人，与红兰斯洛特互认；忠诚牌翻到转换时两人当前阵营互换。',
  assassin: '好人先赢3局后，刺中梅林或亚瑟任一人即可翻盘。',
  morgana: '在派西维尔眼中伪装成梅林。',
  mordred: '梅林看不到你，但亚瑟能看见你。',
  oberon: '不认识其他坏人，其他坏人也不认识你；但梅林看得到你。',
  minion: '认识其他坏人（奥伯伦除外）。',
  lancelotRed: '初始坏人，与蓝兰斯洛特互认；忠诚牌翻到转换时两人当前阵营互换。',
};
const EMOTES = ['🤔', '👍', '👎', '🔥', '😱', '🗡️', '🛡️', '👑', '🤫', '😂'];
let ws = null, state = null, myAvatar = AVATARS[0], selectedTeam = new Set(), identityShown = false;
let lastPhase = null, lastQuestResults = 0, elapsedTimer = null, welcomed = false;
let reconnectAttempts = 0, reconnectTimer = null, intentionalLeave = false;

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); setTimeout(() => t.classList.add('hidden'), 3200); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ---------- 连接 ---------- */
function setConnBanner(text, kind) {
  const el = $('conn-banner'); if (!el) return;
  if (!text) { el.classList.add('hidden'); el.textContent = ''; return; }
  el.textContent = text;
  el.className = kind || '';
}
function connect(onOpen) {
  if (ws && ws.readyState <= 1) { if (ws.readyState === 1) onOpen(); else ws.addEventListener('open', onOpen, { once: true }); return; }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  setConnBanner(reconnectAttempts ? `连接断开了，正在重连回你的座位…（第${reconnectAttempts}次）身份和阶段不会丢。`
    : '正在连接服务器…免费服务器刚睡醒时可能要等一会儿，别重复点按钮。', 'warn');
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.addEventListener('open', () => { reconnectAttempts = 0; setConnBanner(''); onOpen(); });
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'joined') {
      localStorage.setItem('avalon-session', JSON.stringify({ code: msg.code, playerId: msg.playerId, token: msg.token }));
      $('view-home').classList.add('hidden'); $('view-room').classList.remove('hidden'); $('btn-leave').classList.remove('hidden');
      AvalonVoice.onJoined(msg.playerId, msg.spectator);
      if (!welcomed) { welcomed = true; AvalonAudio.narrate('welcome'); }
      toast(msg.reconnected ? '已重连回房间' : msg.spectator ? '已进入观战' : '已进入房间');
    } else if (msg.type === 'state') {
      const prev = state; state = msg.state; render(prev);
    } else if (msg.type === 'error') {
      $('home-error').textContent = msg.error; toast(msg.error);
    } else if (msg.type.startsWith('voice-')) {
      AvalonVoice.handleMessage(msg);
    } else if (msg.type === 'left') {
      AvalonVoice.onLeft();
      localStorage.removeItem('avalon-session');
      location.reload();
    }
  });
  ws.addEventListener('close', () => {
    // 自动重连（断线恢复座位/身份/阶段），页面明确提示，不让玩家以为卡死
    ws = null;
    if (intentionalLeave) return;
    const s = JSON.parse(localStorage.getItem('avalon-session') || 'null');
    if (s && s.playerId) {
      reconnectAttempts++;
      const wait = Math.min(1500 * reconnectAttempts, 8000);
      setConnBanner(`连接断开了，${Math.round(wait / 1000)}秒后自动重连回你的座位…（第${reconnectAttempts}次）别关页面，身份和阶段不会丢。`, 'warn');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => connect(() => send({ type: 'join', code: s.code, playerId: s.playerId, token: s.token })), wait);
    } else {
      setConnBanner('连接失败：服务器可能正在唤醒，等几秒再点一次创建/加入。', 'error');
    }
  });
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
AvalonVoice.init(send, toast);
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
$('btn-leave').onclick = () => { if (confirm('离开房间？你的座位会被释放，正在进行的对局会受影响。')) { intentionalLeave = true; send({ type: 'leave' }); } };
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
    discuss: '💬 讨论阶段（不限时，聊够了再投票）', vote: '🗳️ 投票中（秘密投票）', voteReveal: '🗳️ 亮票！',
    quest: '⚔️ 任务执行中（秘密出牌）', questReveal: '⚔️ 任务揭晓！',
    lady: '🧚 湖中仙女查验（非玩家令牌）', assassination: '🗡️ 刺客刺杀梅林！',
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
  const moods = { night: 'night', propose: 'discuss', discuss: 'discuss', vote: 'vote', voteReveal: 'discuss', quest: 'quest', questReveal: 'discuss', lady: 'lady', assassination: 'assassin', ended: 'ended' };
  AvalonAudio.setMood(moods[phase] || 'lobby');
  if (phase === 'night' && prevPhase !== 'night') { AvalonAudio.sfx('night'); AvalonAudio.narrate('game_start'); AvalonAudio.narrate('night'); identityShown = true; }
  else if (phase === 'propose' && prevPhase === 'night') { AvalonAudio.narrate('night_end'); AvalonAudio.narrate('propose'); identityShown = false; }
  else if (phase === 'propose') AvalonAudio.narrate('propose');
  else if (phase === 'discuss') { AvalonAudio.sfx('discuss'); AvalonAudio.narrate('discuss'); }
  else if (phase === 'vote') { AvalonAudio.sfx('vote'); AvalonAudio.narrate('vote'); }
  else if (phase === 'voteReveal') {
    if (g.voteReveal.passed) { AvalonAudio.sfx('votePass'); AvalonAudio.narrate('vote_pass'); }
    else { AvalonAudio.sfx('voteFail'); AvalonAudio.narrate('vote_fail'); }
  } else if (phase === 'quest') { AvalonAudio.sfx('horn'); AvalonAudio.narrate('quest'); }
  else if (phase === 'questReveal') {
    if (g.questReveal.success) { AvalonAudio.sfx('questSuccess'); AvalonAudio.narrate('quest_success'); }
    else { AvalonAudio.sfx('questFail'); AvalonAudio.narrate('quest_fail'); }
  } else if (phase === 'lady') { AvalonAudio.sfx('lady'); /* 旧旁白念的是旧名称，暂不播放，避免与“湖中仙女”不一致 */ }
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
    const switched = g.switchRevealed[g.switchRevealed.length - 1];
    AvalonAudio.sfx(switched ? 'switch' : 'noSwitch');
    AvalonAudio.narrate(switched ? 'switch' : 'no_switch');
  }
}
function render(prev) {
  if (!state) return;
  onPhaseChange(prev);
  $('room-code').textContent = state.code;
  $('phase-banner').textContent = phaseText();
  renderQuestTrack(); renderPhasePanel(); renderSeats(); renderCenter(); renderActions(); renderIdentity(); renderConfig(); renderHistory(); renderLogChat();
  startElapsed(); AvalonVoice.refresh();
}
function renderQuestTrack() {
  const g = state.game;
  const sizes = g ? g.questSizes : [3, 4, 4, 5, 5];
  $('quest-track').innerHTML = sizes.map((s, i) => {
    const r = g && g.questResults[i];
    const cls = r || (g && g.questIndex === i && g.phase !== 'ended' ? 'cur' : '');
    const label = r === 'success' ? '✅ 成功' : r === 'fail' ? '❌ 失败' : `任务${i + 1} · ${s}人${i === 3 && state.players.length >= 7 ? ' *' : ''}`;
    return `<div class="quest ${cls}">${label}</div>`;
  }).join('') + (g ? `<div class="quest">第${g.proposalAttempt}次组队<br>已否决 ${g.rejects}/3${g.forcedDeparture ? '<br>第4位队长强制发车' : ''}</div>` : '');
}
function seatClickable(p) {
  const g = state.game; if (!g || !state.youId) return false;
  if (g.phase === 'propose' && g.leaderId === state.youId) return true;
  if (g.phase === 'lady' && g.ladyHolder === state.youId && (g.ladyCandidates || []).includes(p.id)) return true;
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
    if (p.isLady && g) tags.push('🧚湖中仙女持有');
    else if (p.hasHeldLady && g) tags.push('🧚曾持有');
    if (!g) tags.push(p.ready ? '✅已准备' : '未准备');
    if (g && g.phase === 'vote') tags.push(p.hasVoted ? '已投票' : '投票中…');
    if (g && g.phase === 'quest' && p.inProposal) tags.push(p.hasQuestCard ? '已出牌' : '出牌中…');
    if (g && g.voteReveal && (g.phase === 'voteReveal' || g.phase === 'ended')) {
      const v = g.voteReveal.votes[p.id];
      if (v !== undefined) tags.push(v ? '<span class="vote-yes">👍赞成</span>' : '<span class="vote-no">👎反对</span>');
    }
    if (p.role && g && g.phase === 'ended') tags.push(`${ROLE_META[p.role][0]}·当前${p.alignment === 'good' ? '好人' : '坏人'}`);
    const vp = AvalonVoice.peerInfo.get(p.id);
    if (vp && vp.micOn) tags.push('🎙️');
    if (p.bot) tags.push('🤖');
    if (!p.connected && !p.bot) tags.push('📴掉线');
    const sel = selectedTeam.has(p.id) ? 'selected' : '';
    return `<div class="seat ${p.id === state.youId ? 'me' : ''} ${p.isLeader ? 'leader' : ''} ${sel} ${AvalonVoice.speakingIds.has(p.id) ? 'speaking' : ''} ${!p.connected && !p.bot ? 'offline' : ''} ${seatClickable(p) ? 'clickable' : ''}"
      style="left:${x}%;top:${y}%" data-pid="${p.id}">
      <div class="ava">${p.avatar}${p.isLeader && g && g.phase !== 'ended' ? '<span class="crown">👑</span>' : ''}${p.isLady && g ? '<span class="lady-token" title="湖中仙女持有人">🧚</span>' : ''}${p.inProposal && g && g.phase !== 'ended' ? '<span class="shield-token" title="任务队员">🛡️</span>' : ''}</div><div class="nm">${p.seat}. ${esc(p.name)}</div>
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
    const lp = state.players.find(x => x.id === pid);
    if (confirm(`用湖中仙女查验${lp.seat}号「${lp.name}」的当前阵营？结果只显示在你的手机，查完令牌交给他。`)) act({ type: 'ladyCheck', target: pid });
  } else if (g.phase === 'assassination') {
    const p = state.players.find(x => x.id === pid);
    if (confirm(`确定刺杀「${p.name}」？他是梅林或亚瑟，坏人就翻盘；刺错好人获胜。`)) act({ type: 'assassinate', target: pid });
  }
}
function renderCenter() {
  const g = state.game;
  let html = '⚔️<br>阿瓦隆';
  if (g) {
    if (g.phase === 'voteReveal') {
      const nextName = state.players.find(p => p.id === g.nextLeaderId)?.name || '';
      html = g.voteReveal.passed ? `✅ 投票通过<br>${g.voteReveal.approve} 赞成`
        : `❌ 队伍被否决<br>${g.voteReveal.approve} 赞成<br><small>队长将顺延至「${esc(nextName)}」</small>`;
    }
    else if (g.phase === 'questReveal') html = g.questReveal.success ? `✅ 任务成功<br>${g.questReveal.fails} 张失败牌` : `❌ 任务失败<br>${g.questReveal.fails} 张失败牌`;
    else if (g.phase === 'ended') html = (g.winner === 'good' ? '🏆 好人获胜' : '💀 坏人获胜') + `<br><small>${esc(g.winReason)}</small>`;
    else if (g.phase === 'discuss') html = `💬 讨论中<br><small>不限时，开麦聊吧</small>`;
    else html = `第${g.questIndex + 1}个任务<br>${g.questSize} 人出征`;
  } else {
    html = `等待开局<br>${state.players.length} 人已入座`;
  }
  $('table-center').innerHTML = html;
}
function phaseDesc() {
  const g = state.game;
  if (!g) return '等待玩家入座，房主设置好人数和角色后开始。';
  const leaderName = state.players.find(p => p.id === g.leaderId)?.name || '';
  const team = g.proposal.map(id => state.players.find(p => p.id === id)?.name).filter(Boolean).join('、');
  const map = {
    night: '🌙 夜晚：看清自己的身份和夜晚信息，确认后等所有人。',
    propose: g.forcedDeparture
      ? `🚨 第4位队长「${leaderName}」必须开车：选 ${g.questSize} 人后直接出发，不再投票。`
      : `👑 第${g.proposalAttempt}次组队，队长「${leaderName}」开车：选 ${g.questSize} 人，不限时，慢慢选。`,
    discuss: `💬 讨论时间：队伍是 ${team}。不限时，开麦聊够了，房主或队长点「结束讨论，开始投票」。`,
    vote: '🗳️ 投票：每人秘密投票，全员投完同时亮票。',
    voteReveal: g.voteReveal && g.voteReveal.passed ? '✅ 投票通过，队伍出发。看清票型，房主点继续。'
      : `❌ 队伍被否决，队长将顺延至下一位重新组队。看清票型，房主点继续。`,
    quest: '⚔️ 任务执行：队员秘密出牌，其他人等结果。',
    questReveal: '⚔️ 任务揭晓：看清结果，房主点继续。',
    lady: `🧚 湖中仙女查验（第${(g.ladyChecks || 0) + 1}/3次）：持有人秘密查验一名从未持有过的人的当前阵营，结果保密，查完令牌交给被查验者。`,
    assassination: '🗡️ 刺客选择刺杀目标：刺中梅林或亚瑟任一人，坏人翻盘；刺错好人获胜。',
    ended: g.winReason || '本局结束。',
  };
  return (g.paused ? '⏸ 已暂停 · ' : '') + (map[g.phase] || g.phase);
}
function renderPhasePanel() {
  const g = state.game;
  $('phase-desc').textContent = phaseDesc();
  const leaderName = g ? (state.players.find(p => p.id === g.leaderId)?.name || '') : '';
  const nextName = g ? (state.players.find(p => p.id === g.nextLeaderId)?.name || '') : '';
  const ladyName = g && g.ladyHolder ? state.players.find(p => p.id === g.ladyHolder) : null;
  const ladyHistoryText = g && g.ladyHistory && g.ladyHistory.length
    ? g.ladyHistory.map(id => { const p = state.players.find(x => x.id === id); return p ? `${p.seat}号${esc(p.name)}` : ''; }).filter(Boolean).join(' → ')
    : '';
  const switchText = g && g.lancelotSwitch && g.lancelotSwitch.enabled
    ? ` · 忠诚牌已翻：${g.lancelotSwitch.revealed.length ? g.lancelotSwitch.revealed.map(x => x ? '转换' : '不变').join('、') : '未翻'}（牌堆剩${g.lancelotSwitch.remainingSwitch}转换/${g.lancelotSwitch.remainingStay}不变${g.lancelotSwitch.nextFlipQuest ? `，第${g.lancelotSwitch.nextFlipQuest}个任务前再翻` : ''}）`
    : '';
  const offline = state.players.filter(p => !p.connected && !p.bot);
  const offlineLine = offline.length
    ? `<br>📴 掉线等待重连：<b>${offline.map(p => p.seat + '号' + esc(p.name)).join('、')}</b>（他们刷新页面会自动回座位；房主可先暂停）`
    : '';
  // 当前等谁：只显示座位/昵称和是否已操作，绝不显示未亮的票或任务牌
  let waitingLine = '';
  if (g && g.phase !== 'ended' && !g.paused) {
    const label = p => `${p.seat}号${esc(p.name)}`;
    if (g.phase === 'night') {
      const wait = state.players.filter(p => !p.nightAcked);
      if (wait.length) waitingLine = `<br>⏳ 还没确认身份：<b>${wait.map(label).join('、')}</b>`;
    } else if (g.phase === 'propose') {
      waitingLine = `<br>⏳ 等队长 <b>${esc(leaderName)}</b> 组队`;
    } else if (g.phase === 'discuss') {
      const idx = Math.max(0, state.players.findIndex(p => p.id === g.leaderId));
      const order = state.players.slice(idx).concat(state.players.slice(0, idx));
      waitingLine = `<br>🗣️ 建议发言顺序（可自由聊，不限时）：${order.map(label).join(' → ')}`;
    } else if (g.phase === 'vote') {
      const wait = state.players.filter(p => !p.hasVoted);
      waitingLine = `<br>⏳ 已投票 ${state.players.length - wait.length}/${state.players.length}` +
        (wait.length ? `，还没投票：<b>${wait.map(label).join('、')}</b>` : '');
    } else if (g.phase === 'quest') {
      const wait = state.players.filter(p => p.inProposal && !p.hasQuestCard);
      if (wait.length) waitingLine = `<br>⏳ 还没出牌的队员：<b>${wait.map(label).join('、')}</b>`;
    } else if (g.phase === 'lady' && ladyName) {
      waitingLine = `<br>⏳ 等湖中仙女持有人 <b>${label(ladyName)}</b> 查验（结果保密）`;
    } else if (g.phase === 'assassination') {
      waitingLine = '<br>⏳ 等刺客选择目标（不公开是谁）';
    } else if (g.phase === 'voteReveal' || g.phase === 'questReveal') {
      waitingLine = '<br>⏳ 看清结果后，等房主继续';
    }
  }
  $('leader-line').innerHTML = (g && g.phase !== 'ended'
    ? `当前队长 <b>👑 ${esc(leaderName)}</b> · 下一位队长 <b>${esc(nextName)}</b> · 第<b>${g.proposalAttempt}</b>次组队 · 已否决 <b>${g.rejects}/3</b> 次${g.forcedDeparture ? ' · <b>第4位队长强制发车</b>' : ''}` +
      (ladyName ? `<br>🧚 湖中仙女（非玩家令牌）持有人 <b>${ladyName.seat}号 ${esc(ladyName.name)}</b> · 已查验 ${g.ladyChecks || 0}/3 次 · 持有顺序：${ladyHistoryText}` : '') +
      (switchText ? `<br>🃏 兰斯洛特${switchText}` : '')
    : '') + waitingLine + offlineLine;
  const isHost = state.hostId === state.youId;
  const bar = $('host-controls');
  if (!g || !isHost || g.phase === 'ended') { bar.innerHTML = ''; return; }
  let html = g.paused
    ? '<button id="h-resume" class="primary">▶ 继续游戏</button>'
    : '<button id="h-pause">⏸ 暂停</button>';
  if (g.phase === 'discuss' && !g.paused) html += '<button id="h-end-discuss" class="primary">结束讨论，开始投票</button>';
  if (['night', 'voteReveal', 'questReveal'].includes(g.phase) && !g.paused) html += '<button id="h-continue" class="primary">继续下一阶段 ▶</button>';
  bar.innerHTML = html;
  const bind = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  bind('h-pause', () => act({ type: 'pause' }));
  bind('h-resume', () => act({ type: 'resume' }));
  bind('h-end-discuss', () => { if (confirm('结束讨论，开始投票？大家聊够了再点。')) act({ type: 'endDiscussion' }); });
  bind('h-continue', () => act({ type: 'continue' }));
}
function startElapsed() {
  clearInterval(elapsedTimer);
  const g = state.game;
  const el = $('phase-elapsed');
  if (!g || !g.phaseStartedAt) { el.textContent = ''; return; }
  const offset = (g.serverNow || Date.now()) - Date.now();
  const tick = () => {
    const sec = Math.max(0, Math.floor((Date.now() + offset - g.phaseStartedAt) / 1000));
    const mm = String(Math.floor(sec / 60)).padStart(2, '0'), ss = String(sec % 60).padStart(2, '0');
    el.textContent = g.phase === 'discuss' ? `已讨论 ${mm}:${ss}（仅供参考，不限时）` : `本阶段已进行 ${mm}:${ss}`;
  };
  tick();
  elapsedTimer = setInterval(tick, 1000);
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
        ? `<span>${g.forcedDeparture ? '第4位队长必须开车，' : ''}点座位选 ${g.questSize} 人（已选 ${selectedTeam.size}）</span><button id="a-propose" class="primary" ${selectedTeam.size === g.questSize ? '' : 'disabled'}>${g.forcedDeparture ? '强制发车，直接出发' : '提交队伍'}</button>`
        : `<span>等队长「${esc(leaderName)}」组队…</span>`;
      break;
    case 'discuss':
      html = `<span>队伍：${g.proposal.map(id => esc(state.players.find(p => p.id === id)?.name)).join('、')}。开麦讨论，不限时。</span>` +
        (g.leaderId === state.youId || isHost ? '<button id="a-vote-start" class="primary">结束讨论，开始投票</button>' : '<span>等房主或队长结束讨论…</span>');
      break;
    case 'vote': {
      const voted = state.players.find(p => p.id === state.youId)?.hasVoted;
      html = voted ? '<span>已投票，等其他人…</span>'
        : '<button id="a-yes" class="primary">👍 赞成</button><button id="a-no" class="danger">👎 反对</button>';
      break;
    }
    case 'voteReveal': case 'questReveal':
      html = isHost ? '<button id="a-continue" class="primary">继续下一阶段 ▶</button>'
        : '<span>看清结果，等房主继续…</span>';
      break;
    case 'quest': {
      const inTeam = g.proposal.includes(state.youId);
      const done = state.players.find(p => p.id === state.youId)?.hasQuestCard;
      html = !inTeam ? '<span>队员执行任务中…</span>' : done ? '<span>已出牌，等其他队员…</span>'
        : `<button id="a-success" class="primary">✅ 成功牌</button>${g.canFail ? '<button id="a-fail" class="danger">❌ 失败牌</button>' : ''}`;
      break;
    }
    case 'lady': {
      const holder = state.players.find(p => p.id === g.ladyHolder);
      html = g.ladyHolder === state.youId
        ? '<span>🧚 你持有湖中仙女：点一名从未持有过的人，秘密查验他的当前阵营（只知好/坏）。</span>'
        : `<span>🧚 ${holder ? holder.seat + '号「' + esc(holder.name) + '」' : '持有人'}正在用湖中仙女查验，结果保密…</span>`;
      break;
    }
    case 'assassination':
      html = g.yourRole === 'assassin' ? '<span>🗡️ 点一名玩家刺杀：刺中梅林或亚瑟任一人就翻盘！</span>' : '<span>刺客正在寻找梅林或亚瑟…</span>';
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
  bind('a-vote-start', () => { if (confirm('结束讨论，开始投票？大家聊够了再点。')) act({ type: 'endDiscussion' }); });
  bind('a-yes', () => act({ type: 'vote', approve: true }));
  bind('a-no', () => act({ type: 'vote', approve: false }));
  bind('a-continue', () => act({ type: 'continue' }));
  bind('a-success', () => act({ type: 'questCard', success: true }));
  bind('a-fail', () => { if (confirm('确定出失败牌？出了不能改。')) act({ type: 'questCard', success: false }); });
  bind('a-rematch', () => { AvalonAudio.narrate('rematch'); act({ type: 'rematch' }); });
  bind('a-force', () => { if (confirm('强制推进会跳过当前阶段（比如有人掉线卡住时用）。确定？')) act({ type: 'forceAdvance' }); });
  bind('a-abort', () => { if (confirm('中止本局回到大厅？')) act({ type: 'abort' }); });
}
function renderIdentity() {
  const box = $('identity-card');
  const g = state.game;
  if (!g || !g.yourRole) { box.innerHTML = ''; return; }
  const [name, side] = ROLE_META[g.yourRole];
  const mePlayer = state.players.find(p => p.id === state.youId);
  const align = g.yourAlignment === 'good' ? '好人阵营' : '坏人阵营';
  const initialAlign = g.yourInitialAlignment === 'good' ? '好人' : '坏人';
  const isLancelot = g.yourRole === 'lancelotBlue' || g.yourRole === 'lancelotRed';
  const alignLine = isLancelot
    ? `初始阵营：${initialAlign} · <b>当前阵营：${align}</b><br>${g.nightInfo ? esc(g.nightInfo.questCardRule || '') : ''}`
    : align;
  const sees = g.nightInfo && g.nightInfo.sees.length
    ? `<div><b>夜晚信息（只显示在你的手机）：</b><br>${g.nightInfo.sees.map(s => `${s.seat}号 ${esc(s.name)}：${esc(s.label)}`).join('<br>')}</div>`
    : (g.nightInfo ? '<div><b>夜晚信息：</b>你看不见任何人的身份。</div>' : '');
  const note = g.nightInfo ? `<div style="color:var(--muted)">${esc(g.nightInfo.note)}</div>` : '';
  const ladyResults = g.privateInfo && (g.privateInfo.ladyResults || (g.privateInfo.ladyResult ? [g.privateInfo.ladyResult] : []));
  const lady = ladyResults && ladyResults.length
    ? `<div>🧚 湖中仙女查验结果（保密）：${ladyResults.map(r => `${r.targetSeat ? r.targetSeat + '号 ' : ''}「${esc(r.targetName)}」当前是${r.alignment === 'good' ? '好人' : '坏人'}`).join('；')}</div>` : '';
  box.innerHTML = `<div class="idcard ${g.yourAlignment === 'good' ? 'good' : 'evil'}">
    ${identityShown
      ? `<div class="role">${mePlayer ? mePlayer.seat + '号 ' : ''}${name}</div><div>${alignLine}</div><div style="color:var(--muted)">${ROLE_DESC[g.yourRole] || ''}</div>${sees}${note}${lady}
         <button class="ghost small" id="id-hide">藏起身份</button>`
      : `<div>🃏 我的身份（点开查看，别让别人看到；切到后台会自动藏起身份）</div><button class="primary" id="id-show">查看身份</button>`}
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
      <label>讨论时间<input value="不限时（房主或队长结束）" disabled></label>
      <label>发牌方式<select id="cfg-assign" ${isHost ? '' : 'disabled'}>
        <option value="random" ${c.assignMode === 'random' ? 'selected' : ''}>随机发牌</option>
        <option value="designated" ${c.assignMode === 'designated' ? 'selected' : ''}>房主指定身份</option></select></label>
      <label>兰斯洛特<select id="cfg-lancelot" ${isHost ? '' : 'disabled'}>
        <option value="fixed" ${c.lancelotMode === 'fixed' ? 'selected' : ''}>固定阵营</option>
        <option value="switch" ${c.lancelotMode === 'switch' ? 'selected' : ''}>忠诚牌转换</option></select></label>
    </div>
    <label><input type="checkbox" id="cfg-lady" ${c.lady ? 'checked' : ''} ${isHost ? '' : 'disabled'} style="width:auto"> 开启湖中仙女（非玩家令牌牌，不占名额；默认7人及以上开启）</label>
    <h4>角色池 ${c.customRoles ? '（已自选）' : '（默认配置，点 +/− 自选）'}</h4>
    ${roleRows}
    ${isHost && c.customRoles ? '<button id="cfg-reset" class="ghost small">恢复默认角色池</button>' : ''}
    ${designated}
    ${state.configErrors.length ? `<p class="error">${state.configErrors.map(esc).join('<br>')}</p>` : '<p style="color:#7ee2a0">配置合法，可以开始</p>'}`;
  if (!isHost) return;
  const sendCfg = patch => act({ type: 'config', config: patch });
  $('cfg-target').onchange = e => sendCfg({ targetPlayers: Number(e.target.value) });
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

function playerLabel(id) {
  const p = state.players.find(x => x.id === id);
  return p ? `${p.seat}号${esc(p.name)}` : '玩家';
}
function renderHistory() {
  const box = $('history'); if (!box) return;
  const g = state.game;
  if (!g || !g.history || !g.history.length) {
    box.innerHTML = '<div class="muted">开局后，每次组队、票型和任务结果都会记在这里，方便推理复盘。</div>';
    return;
  }
  box.innerHTML = g.history.map(h => {
    const team = h.team.map(playerLabel).join('、');
    if (h.type === 'vote') {
      const yes = Object.entries(h.votes).filter(([, v]) => v).map(([id]) => playerLabel(id)).join('、') || '无人';
      const no = Object.entries(h.votes).filter(([, v]) => !v).map(([id]) => playerLabel(id)).join('、') || '无人';
      return `<div class="hist ${h.passed ? 'ok' : 'bad'}"><b>任务${h.quest} · 第${h.attempt || 1}次组队</b> 队长 ${playerLabel(h.leader)}<br>队伍：${team}<br>` +
        `${h.passed ? '✅ 通过' : '❌ 否决'}（${h.approve ?? ''}赞成）<br><span class="vote-yes">👍 ${yes}</span><br><span class="vote-no">👎 ${no}</span></div>`;
    }
    return `<div class="hist ${h.success ? 'ok' : 'bad'}"><b>任务${h.quest} 结果</b>${h.forced ? '（第4位队长强制发车）' : ''} 队长 ${playerLabel(h.leader)}<br>队伍：${team}<br>` +
      `${h.success ? '✅ 成功' : '❌ 失败'} · ${h.fails} 张失败牌</div>`;
  }).join('');
}
function renderLogChat() {
  const g = state.game;
  $('log').innerHTML = g ? g.log.map(l => `<div>${esc(l.text)}</div>`).join('') : '<div>等房主开始游戏。把房间号发给朋友，或加机器人补位。</div>';
  $('log').scrollTop = $('log').scrollHeight;
  $('chat').innerHTML = state.chat.map(m => `<div>${m.avatar} <b>${esc(m.from)}</b>：${esc(m.text)}</div>`).join('');
  $('chat').scrollTop = $('chat').scrollHeight;
}
/* 切到后台/锁屏时自动藏起身份和湖中仙女结果，防旁人瞥见 */
document.addEventListener('visibilitychange', () => {
  if (document.hidden && identityShown) { identityShown = false; if (state) renderIdentity(); }
});
/* 刷新页面自动重连 */
(function restore() {
  const s = JSON.parse(localStorage.getItem('avalon-session') || 'null');
  if (s && s.code && s.playerId) {
    connect(() => send({ type: 'join', code: s.code, playerId: s.playerId, token: s.token }));
  }
})();
