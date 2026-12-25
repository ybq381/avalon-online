'use strict';
/* 阿瓦隆游戏引擎：纯逻辑、服务器权威。所有保密信息只通过 project() 按观看者下发。 */

const ROLES = {
  merlin:        { name: '梅林',       side: 'good', desc: '知道所有坏人（莫德雷德除外），但不能暴露自己。' },
  percival:      { name: '派西维尔',   side: 'good', desc: '看得到梅林和莫甘娜，但分不清谁是谁。' },
  loyal:         { name: '忠臣',       side: 'good', desc: '没有特殊信息，靠推理帮助好人。' },
  lancelotBlue:  { name: '兰斯洛特（蓝）', side: 'good', desc: '与红兰斯洛特互认；转换模式下阵营可能互换。' },
  assassin:      { name: '刺客',       side: 'evil', desc: '好人完成三次任务后，可刺杀梅林翻盘。' },
  morgana:       { name: '莫甘娜',     side: 'evil', desc: '在派西维尔眼中伪装成梅林。' },
  mordred:       { name: '莫德雷德',   side: 'evil', desc: '梅林看不到你。' },
  oberon:        { name: '奥伯伦',     side: 'evil', desc: '不认识其他坏人，其他坏人也不认识你；但梅林看得到你。' },
  minion:        { name: '爪牙',       side: 'evil', desc: '认识其他坏人（奥伯伦除外）。' },
  lancelotRed:   { name: '兰斯洛特（红）', side: 'evil', desc: '与蓝兰斯洛特互认；转换模式下阵营可能互换。' },
};
const UNIQUE_ROLES = ['merlin', 'percival', 'assassin', 'morgana', 'mordred', 'oberon', 'lancelotBlue', 'lancelotRed'];
const SPLIT = { 5: [3, 2], 6: [4, 2], 7: [4, 3], 8: [5, 3], 9: [6, 3], 10: [6, 4], 11: [7, 4], 12: [7, 5] };
const QUEST_SIZES = {
  5: [2, 3, 2, 3, 3], 6: [2, 3, 4, 3, 4], 7: [2, 3, 3, 4, 4],
  8: [3, 4, 4, 5, 5], 9: [3, 4, 4, 5, 5], 10: [3, 4, 4, 5, 5],
  11: [3, 4, 5, 6, 6], 12: [3, 4, 5, 6, 6],
};
function defaultRoleCounts(n) {
  const base = { merlin: 1, percival: 1, loyal: 0, lancelotBlue: 0, assassin: 1, morgana: 1, mordred: 0, oberon: 0, minion: 0, lancelotRed: 0 };
  if (n === 5) base.loyal = 1;
  else if (n === 6) base.loyal = 2;
  else if (n === 7) { base.loyal = 2; base.oberon = 1; }
  else if (n === 8) { base.loyal = 3; base.minion = 1; }
  else if (n === 9) { base.loyal = 4; base.mordred = 1; }
  else if (n === 10) { base.loyal = 4; base.mordred = 1; base.oberon = 1; }
  else if (n === 11) { base.loyal = 4; base.lancelotBlue = 1; base.mordred = 1; base.lancelotRed = 1; }
  else if (n === 12) { base.loyal = 4; base.lancelotBlue = 1; base.mordred = 1; base.oberon = 1; base.lancelotRed = 1; }
  return base;
}
function defaultConfig(n = 8) {
  return {
    targetPlayers: n,
    roleCounts: defaultRoleCounts(n),
    customRoles: false,
    lady: n >= 8,
    lancelotMode: n >= 11 ? 'switch' : 'fixed', // fixed | switch（仅当角色池含红蓝兰斯洛特时生效）
    discussionSec: 90,
    assignMode: 'random', // random | designated
    designated: {}, // playerId -> role
  };
}
let seq = 1;
function uid(prefix) { return prefix + (seq++).toString(36) + Math.random().toString(36).slice(2, 8); }
function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function createRoom(code) {
  return {
    code, hostId: null, players: [], spectators: [], chat: [],
    config: defaultConfig(8), game: null, createdAt: Date.now(), lastActive: Date.now(),
  };
}
function addPlayer(room, { name, avatar, bot = false }) {
  if (room.game && room.game.phase !== 'ended') return { error: '游戏进行中，只能观战' };
  if (room.players.length >= 12) return { error: '房间已满（最多12人）' };
  const p = { id: uid('p'), name: String(name || '玩家').slice(0, 16), avatar: avatar || '🦉', bot: !!bot, connected: true, ready: !!bot, tokenHash: null };
  room.players.push(p);
  if (!room.hostId) room.hostId = p.id;
  return { player: p };
}
function playerById(room, id) { return room.players.find(p => p.id === id) || null; }
function log(room, text, kind = 'info') {
  if (room.game) room.game.log.push({ t: Date.now(), text, kind });
}
function validateConfig(room) {
  const n = room.players.length;
  const errs = [];
  if (n < 5 || n > 12) errs.push(`需要5-12名玩家，当前${n}名`);
  const counts = room.config.roleCounts;
  let total = 0, good = 0, evil = 0;
  for (const [role, c] of Object.entries(counts)) {
    if (!ROLES[role]) { errs.push(`未知角色 ${role}`); continue; }
    if (!Number.isInteger(c) || c < 0 || c > 12) errs.push(`${ROLES[role].name}数量不合法`);
    if (UNIQUE_ROLES.includes(role) && c > 1) errs.push(`${ROLES[role].name}最多1名`);
    total += c; if (ROLES[role].side === 'good') good += c; else evil += c;
  }
  if (SPLIT[n]) {
    if (total !== n) errs.push(`角色总数${total}与玩家人数${n}不一致`);
    if (good !== SPLIT[n][0] || evil !== SPLIT[n][1]) errs.push(`${n}人局应为${SPLIT[n][0]}好${SPLIT[n][1]}坏，当前${good}好${evil}坏`);
  }
  if ((counts.merlin || 0) !== 1) errs.push('必须有且只有1名梅林');
  if ((counts.assassin || 0) !== 1) errs.push('必须有且只有1名刺客');
  const lb = counts.lancelotBlue || 0, lr = counts.lancelotRed || 0;
  if (lb !== lr) errs.push('红蓝兰斯洛特必须成对出现');
  if (room.config.assignMode === 'designated') {
    const need = { ...counts };
    for (const p of room.players) {
      const r = room.config.designated[p.id];
      if (!r) { errs.push(`还没给「${p.name}」指定身份`); break; }
      if (!need[r]) { errs.push(`指定身份与角色池不一致（${ROLES[r] ? ROLES[r].name : r}超出数量）`); break; }
      need[r]--;
    }
  }
  return errs;
}
function startGame(room, rng = Math.random) {
  const errs = validateConfig(room);
  if (errs.length) return { error: errs[0] };
  const n = room.players.length;
  const roles = {};
  if (room.config.assignMode === 'designated') {
    for (const p of room.players) roles[p.id] = room.config.designated[p.id];
  } else {
    const pool = [];
    for (const [role, c] of Object.entries(room.config.roleCounts)) for (let i = 0; i < c; i++) pool.push(role);
    const dealt = shuffle(pool, rng);
    room.players.forEach((p, i) => { roles[p.id] = dealt[i]; });
  }
  const alignments = {};
  for (const p of room.players) alignments[p.id] = ROLES[roles[p.id]].side;
  const firstLeader = Math.floor(rng() * n);
  room.game = {
    phase: 'night', roles, alignments, questIndex: 0, questResults: [],
    leaderIdx: firstLeader, firstLeaderIdx: firstLeader,
    proposal: [], rejects: 0, votes: {}, voteReveal: null,
    questCards: {}, questReveal: null, nightAck: {},
    ladyHolder: room.config.lady ? room.players[(firstLeader - 1 + n) % n].id : null,
    ladyUsedBy: [], ladyPending: false, privateInfo: {},
    assassinTarget: null, winner: null, winReason: null,
    switchDeck: shuffle([true, true, false, false, false], rng), switchRevealed: [],
    history: [], log: [], phaseEndsAt: null, startedAt: Date.now(),
  };
  room.players.forEach(p => { p.ready = p.bot; });
  log(room, `游戏开始，${n}名玩家。首位队长是「${room.players[firstLeader].name}」。`, 'start');
  if (room.game.ladyHolder) log(room, `「${playerById(room, room.game.ladyHolder).name}」持有湖上夫人。`);
  return { ok: true };
}
function nightInfo(room, pid) {
  const g = room.game; if (!g) return null;
  const role = g.roles[pid]; if (!role) return null;
  const nameOf = id => playerById(room, id).name;
  const ids = room.players.map(p => p.id);
  const info = { role, sees: [], note: '' };
  if (role === 'merlin') {
    info.sees = ids.filter(id => id !== pid && g.alignments[id] === 'evil' && g.roles[id] !== 'mordred')
      .map(id => ({ id, name: nameOf(id), label: '坏人' }));
    info.note = '这些是坏人（莫德雷德不在其中）。小心别暴露自己。';
  } else if (role === 'percival') {
    info.sees = ids.filter(id => ['merlin', 'morgana'].includes(g.roles[id]))
      .map(id => ({ id, name: nameOf(id), label: '梅林或莫甘娜' }));
    info.note = '其中一人是梅林，另一人是莫甘娜。';
  } else if (role === 'oberon') {
    info.note = '你不认识其他坏人，他们也不认识你。';
  } else if (ROLES[role].side === 'evil') {
    info.sees = ids.filter(id => id !== pid && g.alignments[id] === 'evil' && g.roles[id] !== 'oberon')
      .map(id => ({ id, name: nameOf(id), label: '坏人同伴' }));
    info.note = '这些是你的坏人同伴（奥伯伦不在其中）。';
  }
  if (role === 'lancelotBlue' || role === 'lancelotRed') {
    const other = ids.find(id => id !== pid && ['lancelotBlue', 'lancelotRed'].includes(g.roles[id]));
    if (other) info.sees.push({ id: other, name: nameOf(other), label: '另一位兰斯洛特' });
    info.note = (info.note ? info.note + ' ' : '') + '你们互认。' +
      (room.config.lancelotMode === 'switch' ? '转换模式：第3、4、5个任务前翻忠诚牌，可能互换阵营。' : '');
  }
  return info;
}
function questSize(room) { return QUEST_SIZES[room.players.length][room.game.questIndex]; }
function failThreshold(room) { return (room.game.questIndex === 3 && room.players.length >= 7) ? 2 : 1; }
function leader(room) { return room.players[room.game.leaderIdx]; }
function endGame(room, winner, reason) {
  const g = room.game;
  g.phase = 'ended'; g.winner = winner; g.winReason = reason; g.phaseEndsAt = null;
  log(room, reason, winner === 'good' ? 'goodWin' : 'evilWin');
}
function nextQuest(room) {
  const g = room.game;
  g.questIndex++; g.rejects = 0; g.proposal = []; g.votes = {}; g.voteReveal = null;
  g.questCards = {}; g.questReveal = null;
  g.leaderIdx = (g.leaderIdx + 1) % room.players.length;
  // 兰斯洛特转换：第3、4、5个任务前翻忠诚牌
  if (room.config.lancelotMode === 'switch' && g.questIndex >= 2 &&
      room.players.some(p => g.roles[p.id] === 'lancelotBlue')) {
    const card = g.switchDeck[g.switchRevealed.length];
    g.switchRevealed.push(card);
    if (card) {
      const blue = room.players.find(p => g.roles[p.id] === 'lancelotBlue');
      const red = room.players.find(p => g.roles[p.id] === 'lancelotRed');
      [g.alignments[blue.id], g.alignments[red.id]] = [g.alignments[red.id], g.alignments[blue.id]];
      log(room, '忠诚牌翻开：红蓝兰斯洛特阵营互换！', 'switch');
    } else {
      log(room, '忠诚牌翻开：兰斯洛特阵营不变。', 'switch');
    }
  }
  g.phase = 'propose';
  log(room, `第${g.questIndex + 1}个任务，队长「${leader(room).name}」选${questSize(room)}人。`);
}
function afterQuestReveal(room) {
  const g = room.game;
  const success = g.questResults.filter(r => r === 'success').length;
  const fail = g.questResults.filter(r => r === 'fail').length;
  if (fail >= 3) return endGame(room, 'evil', '三个任务失败，坏人获胜！');
  if (success >= 3) {
    g.phase = 'assassination';
    log(room, '三个任务成功！刺客现身，选择刺杀目标。', 'assassin');
    return;
  }
  // 湖上夫人：第2、3、4个任务后查验
  if (room.config.lady && g.ladyHolder && g.questIndex >= 1 && g.questIndex <= 3) {
    g.phase = 'lady'; g.ladyPending = true;
    log(room, `湖上夫人「${playerById(room, g.ladyHolder).name}」选择一名玩家查验阵营。`, 'lady');
    return;
  }
  nextQuest(room);
}
function resolveVote(room) {
  const g = room.game;
  const approve = Object.values(g.votes).filter(v => v).length;
  const passed = approve * 2 > room.players.length;
  g.voteReveal = { votes: { ...g.votes }, approve, reject: room.players.length - approve, passed };
  g.history.push({ type: 'vote', quest: g.questIndex + 1, leader: leader(room).id, team: g.proposal.slice(), votes: { ...g.votes }, passed });
  g.phase = 'voteReveal';
  log(room, passed ? `投票通过（${approve}赞成），队伍出发！` : `投票否决（${approve}赞成），队长顺延。`, passed ? 'votePass' : 'voteFail');
}
function afterVoteReveal(room) {
  const g = room.game;
  if (g.voteReveal.passed) {
    g.phase = 'quest'; g.questCards = {};
    log(room, '任务执行中，队员秘密出牌。', 'quest');
  } else {
    g.rejects++;
    if (g.rejects >= 5) return endGame(room, 'evil', '同一任务连续五次组队被否决，坏人获胜！');
    g.leaderIdx = (g.leaderIdx + 1) % room.players.length;
    g.proposal = []; g.votes = {}; g.voteReveal = null; g.phase = 'propose';
    log(room, `第${g.rejects}次否决。新队长「${leader(room).name}」重新组队。`);
  }
}
function resolveQuest(room) {
  const g = room.game;
  const fails = Object.values(g.questCards).filter(v => !v).length;
  const success = fails < failThreshold(room);
  g.questResults.push(success ? 'success' : 'fail');
  g.questReveal = { fails, success, threshold: failThreshold(room) };
  g.history.push({ type: 'quest', quest: g.questIndex + 1, team: g.proposal.slice(), fails, success });
  g.phase = 'questReveal';
  log(room, success ? `任务成功！（${fails}张失败牌）` : `任务失败！（${fails}张失败牌）`, success ? 'questSuccess' : 'questFail');
}
/* act: 返回 {ok} 或 {error}。actor 必须是房间内玩家。 */
function act(room, pid, action) {
  const g = room.game;
  const me = playerById(room, pid);
  if (!me) return { error: '你不在这个房间' };
  const isHost = room.hostId === pid;
  switch (action.type) {
    case 'ready': me.ready = !!action.ready; return { ok: true };
    case 'config': {
      if (!isHost) return { error: '只有房主能改设置' };
      if (g && g.phase !== 'ended') return { error: '游戏进行中不能改设置' };
      const c = action.config || {};
      if (c.targetPlayers && SPLIT[c.targetPlayers]) {
        room.config.targetPlayers = c.targetPlayers;
        if (!c.customRoles && !room.config.customRoles) {
          room.config.roleCounts = defaultRoleCounts(c.targetPlayers);
          room.config.lady = c.targetPlayers >= 8;
          room.config.lancelotMode = c.targetPlayers >= 11 ? 'switch' : 'fixed';
        }
      }
      if (c.roleCounts) { room.config.roleCounts = { ...defaultRoleCounts(5), ...c.roleCounts }; room.config.customRoles = true; }
      if (c.customRoles === false) { room.config.customRoles = false; room.config.roleCounts = defaultRoleCounts(room.config.targetPlayers); }
      if (typeof c.lady === 'boolean') room.config.lady = c.lady;
      if (['fixed', 'switch'].includes(c.lancelotMode)) room.config.lancelotMode = c.lancelotMode;
      if (Number.isFinite(c.discussionSec)) room.config.discussionSec = Math.max(0, Math.min(600, c.discussionSec | 0));
      if (['random', 'designated'].includes(c.assignMode)) room.config.assignMode = c.assignMode;
      if (c.designated && typeof c.designated === 'object') room.config.designated = c.designated;
      return { ok: true };
    }
    case 'start': {
      if (!isHost) return { error: '只有房主能开始' };
      if (g && g.phase !== 'ended') return { error: '游戏已经开始' };
      return startGame(room);
    }
    case 'rematch': {
      if (!isHost) return { error: '只有房主能重开' };
      room.game = null;
      room.players.forEach(p => { p.ready = p.bot; });
      return { ok: true };
    }
    case 'abort': {
      if (!isHost) return { error: '只有房主能中止' };
      room.game = null;
      room.players.forEach(p => { p.ready = p.bot; });
      return { ok: true };
    }
    case 'kick': {
      if (!isHost) return { error: '只有房主能移出玩家' };
      if (g && g.phase !== 'ended') return { error: '游戏进行中不能移人，可用托管/强制推进' };
      const idx = room.players.findIndex(p => p.id === action.target);
      if (idx < 0 || action.target === pid) return { error: '目标不合法' };
      room.players.splice(idx, 1);
      return { ok: true };
    }
  }
  if (!g) return { error: '游戏还没开始' };
  switch (action.type) {
    case 'nightAck': {
      if (g.phase !== 'night') return { error: '现在不是夜晚阶段' };
      g.nightAck[pid] = true;
      if (room.players.every(p => g.nightAck[p.id])) {
        g.phase = 'propose';
        log(room, `夜晚结束。第1个任务，队长「${leader(room).name}」选${questSize(room)}人。`);
      }
      return { ok: true };
    }
    case 'propose': {
      if (g.phase !== 'propose') return { error: '现在不是组队阶段' };
      if (leader(room).id !== pid) return { error: '只有队长能组队' };
      const team = Array.isArray(action.team) ? [...new Set(action.team)] : [];
      if (team.length !== questSize(room)) return { error: `本任务需要选${questSize(room)}人` };
      if (!team.every(id => playerById(room, id))) return { error: '队伍里有不在房间的玩家' };
      g.proposal = team; g.votes = {}; g.voteReveal = null;
      g.phase = 'discuss';
      g.phaseEndsAt = room.config.discussionSec > 0 ? Date.now() + room.config.discussionSec * 1000 : null;
      log(room, `队长「${me.name}」提名：${team.map(id => playerById(room, id).name).join('、')}。讨论后投票。`);
      return { ok: true };
    }
    case 'startVote': {
      if (g.phase !== 'discuss') return { error: '现在不是讨论阶段' };
      if (leader(room).id !== pid && !isHost) return { error: '只有队长或房主能结束讨论' };
      g.phase = 'vote'; g.phaseEndsAt = null;
      log(room, '开始投票，秘密投票、全员投完同时亮票。', 'vote');
      return { ok: true };
    }
    case 'vote': {
      if (g.phase !== 'vote') return { error: '现在不是投票阶段' };
      if (pid in g.votes) return { error: '你已经投过票了' };
      g.votes[pid] = !!action.approve;
      if (Object.keys(g.votes).length === room.players.length) resolveVote(room);
      return { ok: true };
    }
    case 'continue': {
      if (g.phase === 'voteReveal') { afterVoteReveal(room); return { ok: true }; }
      if (g.phase === 'questReveal') { afterQuestReveal(room); return { ok: true }; }
      return { error: '当前阶段不能推进' };
    }
    case 'questCard': {
      if (g.phase !== 'quest') return { error: '现在不是任务阶段' };
      if (!g.proposal.includes(pid)) return { error: '你不在任务队伍里' };
      if (pid in g.questCards) return { error: '你已经出过牌了' };
      const success = !!action.success;
      if (!success && g.alignments[pid] === 'good') return { error: '好人只能出成功牌' };
      g.questCards[pid] = success;
      if (Object.keys(g.questCards).length === g.proposal.length) resolveQuest(room);
      return { ok: true };
    }
    case 'ladyCheck': {
      if (g.phase !== 'lady') return { error: '现在不是湖上夫人阶段' };
      if (g.ladyHolder !== pid) return { error: '只有湖上夫人能查验' };
      const target = playerById(room, action.target);
      if (!target || target.id === pid) return { error: '查验目标不合法' };
      if (g.ladyUsedBy.includes(target.id)) return { error: '不能查验曾经持有湖上夫人的人' };
      g.privateInfo[pid] = { ladyResult: { targetId: target.id, targetName: target.name, alignment: g.alignments[target.id] } };
      g.ladyUsedBy.push(pid);
      g.ladyHolder = target.id; g.ladyPending = false;
      log(room, `查验完成，湖上夫人交给「${target.name}」。`, 'lady');
      nextQuest(room);
      return { ok: true };
    }
    case 'assassinate': {
      if (g.phase !== 'assassination') return { error: '现在不是刺杀阶段' };
      if (g.roles[pid] !== 'assassin') return { error: '只有刺客能刺杀' };
      const target = playerById(room, action.target);
      if (!target || target.id === pid) return { error: '刺杀目标不合法' };
      g.assassinTarget = target.id;
      if (g.roles[target.id] === 'merlin') endGame(room, 'evil', `刺客刺中梅林「${target.name}」，坏人翻盘获胜！`);
      else endGame(room, 'good', `刺客刺杀「${target.name}」失败，梅林安全，好人获胜！`);
      return { ok: true };
    }
    case 'forceAdvance': {
      if (!isHost) return { error: '只有房主能强制推进' };
      return timeout(room, true);
    }
    default: return { error: '未知操作' };
  }
}
/* 超时/强制推进：补齐缺失操作，保证对局不卡死。 */
function timeout(room, force = false) {
  const g = room.game; if (!g) return { error: '没有进行中的游戏' };
  switch (g.phase) {
    case 'night':
      room.players.forEach(p => { g.nightAck[p.id] = true; });
      g.phase = 'propose';
      log(room, `夜晚结束。第${g.questIndex + 1}个任务，队长「${leader(room).name}」组队。`);
      return { ok: true };
    case 'propose': {
      const team = shuffle(room.players.map(p => p.id)).slice(0, questSize(room));
      return act(room, leader(room).id, { type: 'propose', team });
    }
    case 'discuss':
      g.phase = 'vote'; g.phaseEndsAt = null;
      log(room, '讨论时间到，开始投票。', 'vote');
      return { ok: true };
    case 'vote':
      room.players.forEach(p => { if (!(p.id in g.votes)) g.votes[p.id] = false; });
      resolveVote(room); return { ok: true };
    case 'voteReveal': afterVoteReveal(room); return { ok: true };
    case 'quest':
      g.proposal.forEach(id => { if (!(id in g.questCards)) g.questCards[id] = true; });
      resolveQuest(room); return { ok: true };
    case 'questReveal': afterQuestReveal(room); return { ok: true };
    case 'lady': {
      const candidates = room.players.filter(p => p.id !== g.ladyHolder && !g.ladyUsedBy.includes(p.id));
      if (!candidates.length) { nextQuest(room); return { ok: true }; }
      return act(room, g.ladyHolder, { type: 'ladyCheck', target: candidates[0].id });
    }
    case 'assassination': {
      const assassin = room.players.find(p => g.roles[p.id] === 'assassin');
      const candidates = room.players.filter(p => p.id !== assassin.id && g.alignments[p.id] === 'good');
      const target = candidates[Math.floor(Math.random() * candidates.length)] || room.players.find(p => p.id !== assassin.id);
      return act(room, assassin.id, { type: 'assassinate', target: target.id });
    }
    default: return { error: '当前阶段无法推进' };
  }
}
/* 按观看者投影：viewerId 为 null 表示观战。绝不下发他人身份/未亮票/任务牌。 */
function project(room, viewerId) {
  const g = room.game;
  const me = viewerId ? playerById(room, viewerId) : null;
  const ended = g && g.phase === 'ended';
  const out = {
    code: room.code, hostId: room.hostId, youId: viewerId,
    config: {
      ...room.config,
      designated: (viewerId === room.hostId && !g) ? room.config.designated : {},
    },
    configErrors: g ? [] : validateConfig(room),
    players: room.players.map((p, i) => ({
      id: p.id, name: p.name, avatar: p.avatar, bot: p.bot, connected: p.connected,
      ready: p.ready, seat: i + 1, isHost: p.id === room.hostId,
      isLeader: !!g && g.leaderIdx === i,
      inProposal: !!g && g.proposal.includes(p.id),
      hasVoted: !!g && p.id in g.votes,
      hasQuestCard: !!g && p.id in g.questCards,
      nightAcked: !!g && !!g.nightAck[p.id],
      isLady: !!g && g.ladyHolder === p.id,
      role: ended ? g.roles[p.id] : (p.id === viewerId && g ? g.roles[p.id] : null),
      alignment: ended ? g.alignments[p.id] : null,
    })),
    spectatorCount: room.spectators.length,
    chat: room.chat.slice(-100),
    game: null,
  };
  if (g) {
    out.game = {
      phase: g.phase, questIndex: g.questIndex, questResults: g.questResults,
      questSizes: QUEST_SIZES[room.players.length], questSize: questSize(room),
      failThreshold: failThreshold(room), rejects: g.rejects,
      leaderId: leader(room).id, proposal: g.proposal,
      voteReveal: g.phase === 'voteReveal' || ended ? g.voteReveal : null,
      questReveal: g.phase === 'questReveal' || ended ? g.questReveal : null,
      ladyHolder: g.ladyHolder, ladyUsedBy: g.ladyUsedBy,
      winner: g.winner, winReason: g.winReason, assassinTarget: ended ? g.assassinTarget : null,
      switchRevealed: g.switchRevealed, history: g.history, log: g.log.slice(-80),
      phaseEndsAt: g.phaseEndsAt,
      yourRole: me ? g.roles[me.id] : null,
      yourAlignment: me ? g.alignments[me.id] : null,
      nightInfo: me ? nightInfo(room, me.id) : null,
      privateInfo: me ? (g.privateInfo[me.id] || null) : null,
      canFail: me ? g.alignments[me.id] === 'evil' : false,
    };
  }
  return out;
}
module.exports = {
  ROLES, SPLIT, QUEST_SIZES, defaultRoleCounts, defaultConfig,
  createRoom, addPlayer, playerById, validateConfig, startGame,
  act, timeout, project, nightInfo, questSize, failThreshold, shuffle, uid,
};
