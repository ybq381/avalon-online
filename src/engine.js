'use strict';
/* 阿瓦隆游戏引擎：纯逻辑、服务器权威。所有保密信息只通过 project() 按观看者下发。 */

const ROLES = {
  merlin:        { name: '梅林',       side: 'good', desc: '知道所有坏人（莫德雷德除外），但不能暴露自己。' },
  percival:      { name: '派西维尔',   side: 'good', desc: '看得到梅林和莫甘娜，但分不清谁是谁。' },
  loyal:         { name: '忠臣',       side: 'good', desc: '没有特殊信息，靠推理帮助好人。' },
  arthur:        { name: '亚瑟',       side: 'good', desc: '夜晚只能看见莫德雷德是谁，其他人看不见；刺客刺中梅林或亚瑟，坏人翻盘。' },
  lancelotBlue:  { name: '兰斯洛特（蓝）', side: 'good', desc: '初始好人，与红兰斯洛特互认；忠诚牌翻到转换时两人当前阵营互换。' },
  assassin:      { name: '刺客',       side: 'evil', desc: '好人完成三次任务后，可刺杀梅林或亚瑟翻盘。' },
  morgana:       { name: '莫甘娜',     side: 'evil', desc: '在派西维尔眼中伪装成梅林。' },
  mordred:       { name: '莫德雷德',   side: 'evil', desc: '梅林看不到你。' },
  oberon:        { name: '奥伯伦',     side: 'evil', desc: '不认识其他坏人，其他坏人也不认识你；但梅林看得到你。' },
  minion:        { name: '爪牙',       side: 'evil', desc: '认识其他坏人（奥伯伦除外）。' },
  lancelotRed:   { name: '兰斯洛特（红）', side: 'evil', desc: '初始坏人，与蓝兰斯洛特互认；忠诚牌翻到转换时两人当前阵营互换。' },
};
const UNIQUE_ROLES = ['merlin', 'percival', 'arthur', 'assassin', 'morgana', 'mordred', 'oberon', 'lancelotBlue', 'lancelotRed'];
const SPLIT = { 5: [3, 2], 6: [4, 2], 7: [4, 3], 8: [5, 3], 9: [6, 3], 10: [6, 4], 11: [7, 4], 12: [7, 5] };
const QUEST_SIZES = {
  5: [2, 3, 2, 3, 3], 6: [2, 3, 4, 3, 4], 7: [2, 3, 3, 4, 4],
  8: [3, 4, 4, 5, 5], 9: [3, 4, 4, 5, 5], 10: [3, 4, 4, 5, 5],
  11: [3, 4, 5, 6, 6], 12: [3, 4, 5, 6, 6],
};
function defaultRoleCounts(n) {
  const base = { merlin: 1, percival: 1, loyal: 0, arthur: 0, lancelotBlue: 0, assassin: 1, morgana: 1, mordred: 0, oberon: 0, minion: 0, lancelotRed: 0 };
  if (n === 5) { base.arthur = 1; }
  else if (n === 6) { base.arthur = 1; base.loyal = 1; }
  else if (n === 7) { base.arthur = 1; base.loyal = 1; base.oberon = 1; }
  else if (n === 8) { base.arthur = 1; base.loyal = 2; base.minion = 1; }
  else if (n === 9) { base.arthur = 1; base.loyal = 3; base.mordred = 1; }
  else if (n === 10) { base.arthur = 1; base.loyal = 3; base.mordred = 1; base.oberon = 1; }
  else if (n === 11) { base.arthur = 1; base.loyal = 3; base.lancelotBlue = 1; base.mordred = 1; base.lancelotRed = 1; }
  else if (n === 12) { base.arthur = 1; base.loyal = 3; base.lancelotBlue = 1; base.mordred = 1; base.oberon = 1; base.lancelotRed = 1; }
  return base;
}
function defaultConfig(n = 8) {
  return {
    targetPlayers: n,
    roleCounts: defaultRoleCounts(n),
    customRoles: false,
    lady: n >= 7, // 湖中仙女是非玩家令牌牌，默认7人及以上开启
    lancelotMode: n >= 11 ? 'switch' : 'fixed', // fixed | switch（仅当角色池含红蓝兰斯洛特时生效）
    discussionSec: 0, // 讨论不限时：由房主或队长点「结束讨论」才投票，不倒计时、不自动推进
    assignMode: 'random', // random | designated
    assassinTargets: ['merlin', 'arthur'], // 刺中梅林或亚瑟任一人，坏人翻盘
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
  const initialAlignments = { ...alignments };
  room.game = {
    phase: 'night', roles, alignments, initialAlignments, questIndex: 0, questResults: [],
    leaderIdx: firstLeader, firstLeaderIdx: firstLeader,
    proposal: [], rejects: 0, votes: {}, voteReveal: null,
    questCards: {}, questReveal: null, nightAck: {},
    // 湖中仙女是非玩家角色/公开令牌牌：不占玩家名额、不作为身份发牌。
    // 首位队长右手边玩家开局持有（座位按圆桌顺序，右手边为上一号，1号的右手边是最后一位）。
    ladyHolder: room.config.lady ? room.players[(firstLeader - 1 + n) % n].id : null,
    ladyHistory: [], ladyUsedBy: [], ladyChecks: 0, ladyPending: false, privateInfo: {},
    assassinTarget: null, winner: null, winReason: null,
    switchDeck: shuffle([true, true, false, false, false], rng), switchRevealed: [],
    history: [], log: [], phaseStartedAt: Date.now(), phaseEndsAt: null, phaseMinEndsAt: null,
    paused: false, pausedRemainingMs: null, pausedMinRemainingMs: null, startedAt: Date.now(),
  };
  if (room.game.ladyHolder) {
    room.game.ladyHistory = [room.game.ladyHolder];
    room.game.ladyUsedBy = [room.game.ladyHolder]; // 兼容字段：曾经持有者（含当前持有人）
  }
  setPhase(room, 'night');
  room.players.forEach(p => { p.ready = p.bot; });
  const seatOf = id => room.players.findIndex(p => p.id === id) + 1;
  log(room, `游戏开始，${n}名玩家。首位队长是${seatOf(leader(room).id)}号「${leader(room).name}」。`, 'start');
  if (room.game.ladyHolder) log(room, `湖中仙女是非玩家令牌牌，由首位队长右手边的${seatOf(room.game.ladyHolder)}号「${playerById(room, room.game.ladyHolder).name}」开局持有。`, 'lady');
  return { ok: true };
}
function nightInfo(room, pid) {
  const g = room.game; if (!g) return null;
  const role = g.roles[pid]; if (!role) return null;
  const seatOf = id => room.players.findIndex(p => p.id === id) + 1;
  const nameOf = id => playerById(room, id).name;
  const ids = room.players.map(p => p.id);
  // 夜晚名单按开局初始阵营固定：兰斯洛特转换后不更新，避免动态泄露新阵营。
  const initial = g.initialAlignments || g.alignments;
  const entry = (id, label, showRole = true) => ({
    id, seat: seatOf(id), name: nameOf(id),
    role: showRole ? g.roles[id] : null,
    roleName: showRole ? ROLES[g.roles[id]].name : null,
    alignment: showRole ? initial[id] : null,
    label,
  });
  const info = {
    role, roleName: ROLES[role].name, seat: seatOf(pid), name: nameOf(pid),
    initialAlignment: initial[pid], currentAlignment: g.alignments[pid],
    sees: [], note: '',
    questCardRule: g.alignments[pid] === 'good'
      ? '你当前是好人，任务时只能出成功牌。'
      : '你当前是坏人，任务时可以出成功牌，也可以出失败牌。',
  };
  if (role === 'merlin') {
    info.sees = ids.filter(id => id !== pid && initial[id] === 'evil' && g.roles[id] !== 'mordred')
      .map(id => entry(id, `${ROLES[g.roles[id]].name}（坏人）`));
    info.note = '上面是开局时你看到的坏人具体身份；莫德雷德你看不见。兰斯洛特之后转换阵营，这份名单也不会更新。小心别暴露自己。';
  } else if (role === 'arthur') {
    info.sees = ids.filter(id => g.roles[id] === 'mordred')
      .map(id => entry(id, '莫德雷德（坏人）'));
    info.note = info.sees.length
      ? '你只能看见莫德雷德是谁，其他坏人和好人你都看不见。小心，刺客刺中梅林或你，坏人都会翻盘。'
      : '本局没有莫德雷德，你夜晚看不见任何人。小心，刺客刺中梅林或你，坏人都会翻盘。';
  } else if (role === 'percival') {
    info.sees = ids.filter(id => ['merlin', 'morgana'].includes(g.roles[id]))
      .map(id => entry(id, '梅林或莫甘娜', false));
    info.note = info.sees.length >= 2
      ? '这两名候选一人是梅林、一人是莫甘娜，你分不清谁是谁。'
      : '候选里有梅林；本局没有莫甘娜混在其中。';
  } else if (role === 'oberon') {
    info.note = '你是奥伯伦，你看不到坏人队友，他们也看不到你；但梅林能看到你。';
  } else if (role === 'loyal') {
    info.note = '你夜晚看不见任何人，靠发言、投票和任务结果推理。';
  } else if (initial[pid] === 'evil') {
    info.sees = ids.filter(id => id !== pid && initial[id] === 'evil' && g.roles[id] !== 'oberon')
      .map(id => entry(id, `${ROLES[g.roles[id]].name}（坏人同伴）`));
    info.note = '上面是开局时你的坏人同伴具体身份；奥伯伦不在其中，你也看不见奥伯伦。兰斯洛特之后转换阵营，这份名单也不会更新。';
  } else if (role === 'lancelotBlue') {
    info.note = '你开局是好人，看不见其他坏人同伴。';
  }
  if (role === 'lancelotBlue' || role === 'lancelotRed') {
    const other = ids.find(id => id !== pid && ['lancelotBlue', 'lancelotRed'].includes(g.roles[id]));
    if (other) {
      const otherEntry = entry(other, `${ROLES[g.roles[other]].name}（另一位兰斯洛特，初始${initial[other] === 'good' ? '好人' : '坏人'}）`);
      // 红兰斯洛特的坏人同伴名单里没有蓝兰斯洛特；蓝兰斯洛特原本名单为空。互认信息单独补入且不重复。
      if (!info.sees.some(x => x.id === other)) info.sees.push(otherEntry);
      info.lancelot = {
        otherId: other, otherSeat: seatOf(other), otherName: nameOf(other),
        otherRole: g.roles[other], otherInitialAlignment: initial[other],
        // 两人当前阵营始终相反；只给本人看，不公开谁是兰斯洛特。
        otherCurrentAlignment: g.alignments[other],
        mode: room.config.lancelotMode,
        switchRevealed: (g.switchRevealed || []).slice(),
      };
    }
    info.note = (info.note ? info.note + ' ' : '') +
      `你们互认。你初始是${initial[pid] === 'good' ? '好人' : '坏人'}，当前是${g.alignments[pid] === 'good' ? '好人' : '坏人'}。` +
      (room.config.lancelotMode === 'switch'
        ? '忠诚牌共5张（2张转换、3张不变），在第3、4、5个任务开始前各翻1张；翻到转换，两人当前阵营互换，翻到不变则保持。'
        : '本局兰斯洛特固定阵营，不翻忠诚牌。') +
      info.questCardRule;
  }
  return info;
}
function questSize(room) { return QUEST_SIZES[room.players.length][room.game.questIndex]; }
function failThreshold(room) { return (room.game.questIndex === 3 && room.players.length >= 7) ? 2 : 1; }
function leader(room) { return room.players[room.game.leaderIdx]; }
/* 阶段节奏：不倒计时、不自动到时推进。
   讨论停留到房主或队长结束讨论；揭晓停留到房主继续；组队/投票/出牌等真人操作。
   phaseStartedAt 仅供页面显示已用时长参考。 */
function setPhase(room, phase) {
  const g = room.game;
  g.phase = phase;
  g.phaseStartedAt = Date.now();
  g.phaseEndsAt = null;
  g.phaseMinEndsAt = null;
  g.paused = false; g.pausedRemainingMs = null; g.pausedMinRemainingMs = null;
}
function endGame(room, winner, reason) {
  const g = room.game;
  g.winner = winner; g.winReason = reason; setPhase(room, 'ended');
  log(room, reason, winner === 'good' ? 'goodWin' : 'evilWin');
}
function nextQuest(room) {
  const g = room.game;
  g.questIndex++; g.rejects = 0; g.proposal = []; g.votes = {}; g.voteReveal = null;
  g.questCards = {}; g.questReveal = null;
  g.leaderIdx = (g.leaderIdx + 1) % room.players.length;
  // 兰斯洛特转换：忠诚牌5张（2转换、3不变）洗牌，第3、4、5个任务开始前各翻1张。
  // 只公开翻牌结果，不公开谁是兰斯洛特；夜晚名单仍按初始阵营固定，不随转换更新。
  const hasLancelotPair = room.players.some(p => g.roles[p.id] === 'lancelotBlue') &&
    room.players.some(p => g.roles[p.id] === 'lancelotRed');
  if (room.config.lancelotMode === 'switch' && hasLancelotPair &&
      g.questIndex >= 2 && g.questIndex <= 4 &&
      g.switchRevealed.length < g.questIndex - 1) {
    const card = g.switchDeck[g.switchRevealed.length];
    g.switchRevealed.push(card);
    const remaining = g.switchDeck.slice(g.switchRevealed.length);
    const remainText = `牌堆还剩${remaining.length}张（${remaining.filter(Boolean).length}张转换、${remaining.filter(x => !x).length}张不变）`;
    if (card) {
      const blue = room.players.find(p => g.roles[p.id] === 'lancelotBlue');
      const red = room.players.find(p => g.roles[p.id] === 'lancelotRed');
      [g.alignments[blue.id], g.alignments[red.id]] = [g.alignments[red.id], g.alignments[blue.id]];
      log(room, `第${g.questIndex + 1}个任务开始前翻开忠诚牌：转换！红蓝兰斯洛特当前阵营互换（不公开谁是兰斯洛特）。${remainText}。`, 'switch');
    } else {
      log(room, `第${g.questIndex + 1}个任务开始前翻开忠诚牌：不变，兰斯洛特保持当前阵营（不公开谁是兰斯洛特）。${remainText}。`, 'switch');
    }
  }
  setPhase(room, 'propose');
  log(room, `队长顺延至「${leader(room).name}」。第${g.questIndex + 1}个任务，由他选${questSize(room)}人组队。`, 'leaderNext');
}
function afterQuestReveal(room) {
  const g = room.game;
  const success = g.questResults.filter(r => r === 'success').length;
  const fail = g.questResults.filter(r => r === 'fail').length;
  if (fail >= 3) return endGame(room, 'evil', '三个任务失败，坏人获胜！');
  if (success >= 3) {
    setPhase(room, 'assassination');
    log(room, '三个任务成功！刺客现身，选择刺杀目标。', 'assassin');
    return;
  }
  // 湖中仙女（非玩家令牌牌）：第2、3、4个任务结算后且游戏未结束时查验，最多3次。
  if (room.config.lady && g.ladyHolder && g.questIndex >= 1 && g.questIndex <= 3 && (g.ladyChecks || 0) < 3) {
    const candidates = room.players.filter(p => p.id !== g.ladyHolder && !(g.ladyHistory || []).includes(p.id));
    if (candidates.length) {
      setPhase(room, 'lady'); g.ladyPending = true;
      const holderSeat = room.players.findIndex(p => p.id === g.ladyHolder) + 1;
      log(room, `湖中仙女查验（第${(g.ladyChecks || 0) + 1}/3次）：持有人${holderSeat}号「${playerById(room, g.ladyHolder).name}」秘密查验一名从未持有过湖中仙女的玩家当前阵营。`, 'lady');
      return;
    }
  }
  nextQuest(room);
}
function resolveVote(room) {
  const g = room.game;
  const approve = Object.values(g.votes).filter(v => v).length;
  const passed = approve * 2 > room.players.length;
  g.voteReveal = { votes: { ...g.votes }, approve, reject: room.players.length - approve, passed };
  g.history.push({ type: 'vote', quest: g.questIndex + 1, attempt: g.rejects + 1, leader: leader(room).id, team: g.proposal.slice(), votes: { ...g.votes }, approve, reject: room.players.length - approve, passed });
  setPhase(room, 'voteReveal');
  const nextLeader = room.players[(g.leaderIdx + 1) % room.players.length];
  log(room, passed ? `投票通过（${approve}赞成），队伍出发！`
    : g.rejects >= 2
      ? `投票否决（${approve}赞成）。队伍被否决，队长将顺延至「${nextLeader.name}」，他是第4位队长，必须开车强制发车。`
      : `投票否决（${approve}赞成）。队伍被否决，队长将顺延至「${nextLeader.name}」。`,
    passed ? 'votePass' : 'voteFail');
}
function afterVoteReveal(room) {
  const g = room.game;
  if (g.voteReveal.passed) {
    setPhase(room, 'quest'); g.questCards = {};
    log(room, '任务执行中，队员秘密出牌。', 'quest');
  } else {
    g.rejects++;
    g.leaderIdx = (g.leaderIdx + 1) % room.players.length;
    g.proposal = []; g.votes = {}; g.voteReveal = null; setPhase(room, 'propose');
    if (g.rejects >= 3) {
      log(room, `队伍被否决（第${g.rejects}次），队长顺延至「${leader(room).name}」。他是第4位队长，必须开车：选定队伍直接出发，不再投票。`, 'leaderNext');
    } else {
      log(room, `队伍被否决（第${g.rejects}次），队长顺延至「${leader(room).name}」，由他重新组队开车。`, 'leaderNext');
    }
  }
}
function resolveQuest(room) {
  const g = room.game;
  const fails = Object.values(g.questCards).filter(v => !v).length;
  const success = fails < failThreshold(room);
  g.questResults.push(success ? 'success' : 'fail');
  g.questReveal = { fails, success, threshold: failThreshold(room) };
  g.history.push({ type: 'quest', quest: g.questIndex + 1, attempt: g.rejects + 1, forced: g.rejects >= 3, leader: leader(room).id, team: g.proposal.slice(), fails, success });
  setPhase(room, 'questReveal');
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
          room.config.lady = c.targetPlayers >= 7;
          room.config.lancelotMode = c.targetPlayers >= 11 ? 'switch' : 'fixed';
        }
      }
      if (c.roleCounts) { room.config.roleCounts = { ...defaultRoleCounts(5), ...c.roleCounts }; room.config.customRoles = true; }
      if (c.customRoles === false) { room.config.customRoles = false; room.config.roleCounts = defaultRoleCounts(room.config.targetPlayers); }
      if (typeof c.lady === 'boolean') room.config.lady = c.lady;
      if (['fixed', 'switch'].includes(c.lancelotMode)) room.config.lancelotMode = c.lancelotMode;
      if (Number.isFinite(c.discussionSec)) room.config.discussionSec = 0; // 讨论不限时，玩家自己决定
      if (['random', 'designated'].includes(c.assignMode)) room.config.assignMode = c.assignMode;
      if (Array.isArray(c.assassinTargets)) {
        const t = c.assassinTargets.filter(r => ['merlin', 'arthur'].includes(r));
        room.config.assassinTargets = t.length ? [...new Set(t)] : ['merlin', 'arthur'];
      }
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
  if (g.paused && !['resume', 'forceAdvance'].includes(action.type)) return { error: '游戏已暂停，等房主继续' };
  switch (action.type) {
    case 'nightAck': {
      if (g.phase !== 'night') return { error: '现在不是夜晚阶段' };
      g.nightAck[pid] = true;
      if (room.players.every(p => g.nightAck[p.id])) {
        setPhase(room, 'propose');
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
      if (g.rejects >= 3) {
        // 家规：第4位队长必须开车，选定队伍直接出发，不再投票否决
        setPhase(room, 'quest'); g.questCards = {};
        log(room, `第4位队长「${me.name}」强制发车：${team.map(id => playerById(room, id).name).join('、')} 直接出发执行任务，不再投票。`, 'quest');
        return { ok: true };
      }
      setPhase(room, 'discuss');
      log(room, `第${g.rejects + 1}次组队，队长「${me.name}」提名：${team.map(id => playerById(room, id).name).join('、')}。进入讨论阶段，讨论多久由大家决定，房主或队长点「结束讨论，开始投票」后才投票。`, 'discuss');
      return { ok: true };
    }
    case 'startVote':
    case 'endDiscussion': {
      if (g.phase !== 'discuss') return { error: '现在不是讨论阶段' };
      if (!isHost && leader(room).id !== pid) return { error: '只有房主或队长能结束讨论' };
      setPhase(room, 'vote');
      log(room, `${isHost ? '房主' : '队长'}结束讨论，开始投票，秘密投票、全员投完同时亮票。`, 'vote');
      return { ok: true };
    }
    case 'pause': {
      if (!isHost) return { error: '只有房主能暂停' };
      if (g.phase === 'ended') return { error: '游戏已结束' };
      const now = Date.now();
      g.paused = true;
      g.pausedRemainingMs = g.phaseEndsAt ? Math.max(0, g.phaseEndsAt - now) : null;
      g.pausedMinRemainingMs = g.phaseMinEndsAt ? Math.max(0, g.phaseMinEndsAt - now) : null;
      log(room, '房主暂停了游戏。', 'pause');
      return { ok: true };
    }
    case 'resume': {
      if (!isHost) return { error: '只有房主能继续' };
      if (!g.paused) return { error: '游戏没有暂停' };
      const now = Date.now();
      g.paused = false;
      g.phaseEndsAt = g.pausedRemainingMs === null ? null : now + g.pausedRemainingMs;
      g.phaseMinEndsAt = g.pausedMinRemainingMs === null ? null : now + g.pausedMinRemainingMs;
      g.pausedRemainingMs = null; g.pausedMinRemainingMs = null;
      log(room, '房主继续游戏。', 'pause');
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
      if (!isHost) return { error: '只有房主能继续下一阶段' };
      if (!['night', 'voteReveal', 'questReveal'].includes(g.phase)) return { error: '当前阶段不能推进' };
      if (g.phase === 'night') {
        setPhase(room, 'propose');
        log(room, `夜晚结束。第${g.questIndex + 1}个任务，队长「${leader(room).name}」选${questSize(room)}人。`);
        return { ok: true };
      }
      if (g.phase === 'voteReveal') { afterVoteReveal(room); return { ok: true }; }
      afterQuestReveal(room); return { ok: true };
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
      if (g.phase !== 'lady') return { error: '现在不是湖中仙女查验阶段' };
      if (g.ladyHolder !== pid) return { error: '只有湖中仙女当前持有人能查验' };
      if ((g.ladyChecks || 0) >= 3) return { error: '湖中仙女最多查验3次' };
      const target = playerById(room, action.target);
      if (!target || target.id === pid) return { error: '查验目标不合法' };
      if ((g.ladyHistory || []).includes(target.id)) return { error: '不能查验曾经持有或使用过湖中仙女的人' };
      const targetSeat = room.players.findIndex(p => p.id === target.id) + 1;
      // 只查当前阵营（好/坏），不显示具体角色；结果只存进查验者自己的 privateInfo。
      const result = {
        targetId: target.id, targetSeat, targetName: target.name,
        alignment: g.alignments[target.id], questIndex: g.questIndex, checkNumber: (g.ladyChecks || 0) + 1,
      };
      const prev = g.privateInfo[pid] || {};
      g.privateInfo[pid] = { ...prev, ladyResult: result, ladyResults: [...(prev.ladyResults || []), result] };
      g.ladyChecks = (g.ladyChecks || 0) + 1;
      g.ladyHolder = target.id; g.ladyPending = false;
      g.ladyHistory = [...(g.ladyHistory || []), target.id];
      g.ladyUsedBy = g.ladyHistory.slice();
      log(room, `湖中仙女查验完成（结果保密），令牌交给${targetSeat}号「${target.name}」。`, 'lady');
      nextQuest(room);
      return { ok: true };
    }
    case 'assassinate': {
      if (g.phase !== 'assassination') return { error: '现在不是刺杀阶段' };
      if (g.roles[pid] !== 'assassin') return { error: '只有刺客能刺杀' };
      const target = playerById(room, action.target);
      if (!target || target.id === pid) return { error: '刺杀目标不合法' };
      g.assassinTarget = target.id;
      const targets = room.config.assassinTargets && room.config.assassinTargets.length ? room.config.assassinTargets : ['merlin', 'arthur'];
      if (targets.includes(g.roles[target.id])) {
        endGame(room, 'evil', `刺客刺中${ROLES[g.roles[target.id]].name}「${target.name}」，坏人翻盘获胜！`);
      } else {
        endGame(room, 'good', `刺客刺杀「${target.name}」失败，梅林安全，好人获胜！`);
      }
      return { ok: true };
    }
    case 'forceAdvance': {
      if (!isHost) return { error: '只有房主能强制推进' };
      return timeout(room, true);
    }
    default: return { error: '未知操作' };
  }
}
/* 不倒计时、不自动到时推进：tick 永不转换阶段（保留接口兼容）。
   讨论靠房主/队长结束，揭晓靠房主继续，其余阶段等真人操作。 */
function tick(room, now = Date.now()) { return false; }
/* 房主强制推进/测试兜底：补齐缺失操作。服务器定时器不会对无截止阶段调用它。 */
function timeout(room, force = false) {
  const g = room.game; if (!g) return { error: '没有进行中的游戏' };
  switch (g.phase) {
    case 'night':
      room.players.forEach(p => { g.nightAck[p.id] = true; });
      setPhase(room, 'propose');
      log(room, `夜晚结束。第${g.questIndex + 1}个任务，队长「${leader(room).name}」组队。`);
      return { ok: true };
    case 'propose': {
      const team = shuffle(room.players.map(p => p.id)).slice(0, questSize(room));
      return act(room, leader(room).id, { type: 'propose', team });
    }
    case 'discuss':
      setPhase(room, 'vote');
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
      const candidates = room.players.filter(p => p.id !== g.ladyHolder && !(g.ladyHistory || g.ladyUsedBy || []).includes(p.id));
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
      hasHeldLady: !!g && (g.ladyHistory || []).includes(p.id),
      role: ended ? g.roles[p.id] : (p.id === viewerId && g ? g.roles[p.id] : null),
      alignment: ended ? g.alignments[p.id] : null,
      initialAlignment: ended ? (g.initialAlignments || g.alignments)[p.id] : null,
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
      proposalAttempt: g.rejects + 1, forcedDeparture: g.rejects >= 3,
      leaderId: leader(room).id,
      nextLeaderId: room.players[(g.leaderIdx + 1) % room.players.length].id,
      proposal: g.proposal,
      voteReveal: g.phase === 'voteReveal' || ended ? g.voteReveal : null,
      questReveal: g.phase === 'questReveal' || ended ? g.questReveal : null,
      ladyEnabled: !!room.config.lady,
      ladyHolder: g.ladyHolder, ladyHistory: (g.ladyHistory || []).slice(), ladyUsedBy: (g.ladyHistory || []).slice(),
      ladyChecks: g.ladyChecks || 0, ladyMaxChecks: 3,
      ladyCandidates: g.phase === 'lady'
        ? room.players.filter(p => p.id !== g.ladyHolder && !(g.ladyHistory || []).includes(p.id)).map(p => p.id)
        : [],
      winner: g.winner, winReason: g.winReason, assassinTarget: ended ? g.assassinTarget : null,
      switchRevealed: g.switchRevealed,
      lancelotSwitch: {
        enabled: room.config.lancelotMode === 'switch' &&
          room.players.some(p => g.roles[p.id] === 'lancelotBlue') &&
          room.players.some(p => g.roles[p.id] === 'lancelotRed'),
        revealed: g.switchRevealed.slice(),
        remainingSwitch: g.switchDeck.slice(g.switchRevealed.length).filter(Boolean).length,
        remainingStay: g.switchDeck.slice(g.switchRevealed.length).filter(x => !x).length,
        nextFlipQuest: g.switchRevealed.length < 3 ? g.switchRevealed.length + 3 : null,
      },
      history: g.history, log: g.log.slice(-80),
      phaseStartedAt: g.phaseStartedAt, phaseEndsAt: g.phaseEndsAt, phaseMinEndsAt: g.phaseMinEndsAt,
      paused: !!g.paused, serverNow: Date.now(),
      yourRole: me ? g.roles[me.id] : null,
      yourAlignment: me ? g.alignments[me.id] : null,
      yourInitialAlignment: me ? (g.initialAlignments || g.alignments)[me.id] : null,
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
  act, timeout, tick, project, nightInfo, questSize, failThreshold, shuffle, uid,
};
