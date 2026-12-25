'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const engine = require('../src/engine');
const { botAction } = require('../src/bots');

function makeRoom(n, configPatch) {
  const room = engine.createRoom('123456');
  room.config = engine.defaultConfig(n);
  if (configPatch) Object.assign(room.config, configPatch);
  for (let i = 0; i < n; i++) engine.addPlayer(room, { name: 'P' + (i + 1), avatar: '🦁', bot: true });
  room.hostId = room.players[0].id;
  return room;
}
function playFullGame(room, maxSteps = 3000) {
  let res = engine.act(room, room.hostId, { type: 'start' });
  assert.ok(!res.error, res.error);
  let steps = 0;
  while (room.game.phase !== 'ended' && steps++ < maxSteps) {
    let acted = false;
    for (const p of room.players) {
      const a = botAction(room, p.id);
      if (a) { const r = engine.act(room, p.id, a); assert.ok(!r.error, `${a.type}: ${r.error}`); acted = true; }
      // 每步校验保密投影
      const view = engine.project(room, p.id);
      for (const vp of view.players) {
        if (vp.id !== p.id && room.game.phase !== 'ended') assert.strictEqual(vp.role, null, '他人身份泄漏');
      }
      if (view.game && view.game.phase === 'vote') assert.strictEqual(view.game.voteReveal, null, '未亮票泄漏');
    }
    if (!acted) { const r = engine.timeout(room); assert.ok(!r.error, r.error); }
  }
  assert.strictEqual(room.game.phase, 'ended', '对局应在有限步内结束');
  assert.ok(['good', 'evil'].includes(room.game.winner));
  return room.game;
}

for (const n of [5, 6, 7, 8, 9, 10, 11, 12]) {
  test(`机器人完整对局 ${n} 人 x15`, () => {
    let goodWins = 0;
    for (let i = 0; i < 15; i++) {
      const g = playFullGame(makeRoom(n));
      if (g.winner === 'good') goodWins++;
      const success = g.questResults.filter(r => r === 'success').length;
      const fail = g.questResults.filter(r => r === 'fail').length;
      assert.ok(success <= 3 && fail <= 3);
      if (fail === 3) assert.strictEqual(g.winner, 'evil');
    }
    console.log(`${n}人 好人胜率 ${goodWins}/15`);
  });
}
test('随机人数与自选角色压测 120 局', () => {
  for (let i = 0; i < 120; i++) {
    const n = 5 + Math.floor(Math.random() * 8);
    playFullGame(makeRoom(n));
  }
});
test('指定身份模式', () => {
  const room = makeRoom(7);
  room.config.assignMode = 'designated';
  const roles = ['merlin', 'percival', 'arthur', 'loyal', 'morgana', 'assassin', 'oberon'];
  room.players.forEach((p, i) => { room.config.designated[p.id] = roles[i]; });
  const g = playFullGame(room);
  assert.strictEqual(g.roles[room.players[0].id], 'merlin');
});
test('夜晚信息保密规则', () => {
  const room = makeRoom(10);
  engine.act(room, room.hostId, { type: 'start' });
  const byRole = r => room.players.find(p => room.game.roles[p.id] === r);
  const merlinInfo = engine.nightInfo(room, byRole('merlin').id);
  assert.ok(!merlinInfo.sees.some(s => s.id === byRole('mordred').id), '梅林不应看到莫德雷德');
  assert.ok(merlinInfo.sees.some(s => s.id === byRole('oberon').id), '梅林应看到奥伯伦');
  const oberonInfo = engine.nightInfo(room, byRole('oberon').id);
  assert.strictEqual(oberonInfo.sees.length, 0, '奥伯伦谁都不认识');
  const assassinInfo = engine.nightInfo(room, byRole('assassin').id);
  assert.ok(!assassinInfo.sees.some(s => s.id === byRole('oberon').id), '坏人不应看到奥伯伦');
  const percivalInfo = engine.nightInfo(room, byRole('percival').id);
  assert.strictEqual(percivalInfo.sees.length, 2, '派西维尔看到两人');
});
test('平票否决；前3位可否决，第4位队长强制发车，无五连否决', () => {
  const room = makeRoom(6);
  engine.act(room, room.hostId, { type: 'start' });
  room.players.forEach(p => engine.act(room, p.id, { type: 'nightAck' }));
  const size = engine.questSize(room);
  for (let round = 0; round < 3; round++) {
    const leader = room.players[room.game.leaderIdx];
    assert.strictEqual(room.game.proposalAttempt, undefined); // 内部以 rejects 计，投影才有 attempt
    engine.act(room, leader.id, { type: 'propose', team: room.players.slice(0, size).map(p => p.id) });
    assert.strictEqual(room.game.phase, 'discuss');
    engine.act(room, room.hostId, { type: 'endDiscussion' });
    room.players.forEach((p, i) => engine.act(room, p.id, { type: 'vote', approve: i < 3 })); // 3/6 平票否决
    assert.strictEqual(room.game.voteReveal.passed, false);
    engine.act(room, room.hostId, { type: 'continue' });
    assert.notStrictEqual(room.game.phase, 'ended', '没有五连否决直接获胜');
  }
  assert.strictEqual(room.game.rejects, 3);
  const view = engine.project(room, room.hostId);
  assert.strictEqual(view.game.proposalAttempt, 4);
  assert.strictEqual(view.game.forcedDeparture, true);
  const fourth = room.players[room.game.leaderIdx];
  const r = engine.act(room, fourth.id, { type: 'propose', team: room.players.slice(0, size).map(p => p.id) });
  assert.ok(!r.error, r.error);
  assert.strictEqual(room.game.phase, 'quest', '第4位队长选完直接出发，不投票');
  assert.strictEqual(Object.keys(room.game.votes).length, 0);
});

test('亚瑟视野仅莫德雷德；刺中亚瑟坏人胜、刺中忠臣好人胜', () => {
  const room = makeRoom(10);
  engine.act(room, room.hostId, { type: 'start' });
  const byRole = r => room.players.find(p => room.game.roles[p.id] === r);
  const arthur = byRole('arthur'), mordred = byRole('mordred');
  assert.ok(arthur && mordred, '默认10人配置应含亚瑟和莫德雷德');
  const info = engine.nightInfo(room, arthur.id);
  assert.strictEqual(info.sees.length, 1);
  assert.strictEqual(info.sees[0].id, mordred.id);
  assert.strictEqual(info.sees[0].label, '莫德雷德（坏人）');
  assert.strictEqual(info.sees[0].seat, room.players.findIndex(p => p.id === mordred.id) + 1);
  // 莫德雷德不因此看见亚瑟（他的视野里只有坏人同伴）
  const mordredInfo = engine.nightInfo(room, mordred.id);
  assert.ok(!mordredInfo.sees.some(x => x.id === arthur.id));
  // 刺中亚瑟 -> 坏人胜
  room.game.phase = 'assassination';
  const assassin = byRole('assassin');
  engine.act(room, assassin.id, { type: 'assassinate', target: arthur.id });
  assert.strictEqual(room.game.phase, 'ended');
  assert.strictEqual(room.game.winner, 'evil');
  // 刺中忠臣 -> 好人胜
  const room2 = makeRoom(10);
  engine.act(room2, room2.hostId, { type: 'start' });
  const byRole2 = r => room2.players.find(p => room2.game.roles[p.id] === r);
  room2.game.phase = 'assassination';
  engine.act(room2, byRole2('assassin').id, { type: 'assassinate', target: byRole2('loyal').id });
  assert.strictEqual(room2.game.winner, 'good');
  // 刺中梅林仍坏人胜
  const room3 = makeRoom(10);
  engine.act(room3, room3.hostId, { type: 'start' });
  const byRole3 = r => room3.players.find(p => room3.game.roles[p.id] === r);
  room3.game.phase = 'assassination';
  engine.act(room3, byRole3('assassin').id, { type: 'assassinate', target: byRole3('merlin').id });
  assert.strictEqual(room3.game.winner, 'evil');
});
test('配置校验拦截非法角色池', () => {
  const room = makeRoom(8);
  room.config.roleCounts.merlin = 2;
  assert.ok(engine.validateConfig(room).length > 0);
  const r = engine.act(room, room.hostId, { type: 'start' });
  assert.ok(r.error);
});
test('观战投影无身份', () => {
  const room = makeRoom(8);
  engine.act(room, room.hostId, { type: 'start' });
  const view = engine.project(room, null);
  assert.ok(view.players.every(p => p.role === null));
  assert.strictEqual(view.game.yourRole, null);
  assert.strictEqual(view.game.nightInfo, null);
});

test('讨论不限时：不自动结束，房主或队长结束才投票；机器人不抢推', () => {
  const room = makeRoom(5);
  assert.strictEqual(room.config.discussionSec, 0);
  engine.act(room, room.hostId, { type: 'start' });
  room.players.forEach(p => engine.act(room, p.id, { type: 'nightAck' }));
  assert.strictEqual(room.game.phase, 'propose');
  const leader = room.players[room.game.leaderIdx];
  const size = engine.questSize(room);
  engine.act(room, leader.id, { type: 'propose', team: room.players.slice(0, size).map(p => p.id) });
  assert.strictEqual(room.game.phase, 'discuss');
  assert.strictEqual(room.game.phaseEndsAt, null, '讨论不应有截止时间');
  // 过了很久也不自动推进
  assert.strictEqual(engine.tick(room, Date.now() + 3600 * 1000), false);
  assert.strictEqual(room.game.phase, 'discuss');
  // 机器人（含队长机器人）不能结束讨论
  room.players.forEach(p => assert.strictEqual(botAction(room, p.id), null));
  // 非房主非队长不能结束
  const other = room.players.find(p => p.id !== room.hostId && p.id !== leader.id);
  assert.ok(engine.act(room, other.id, { type: 'endDiscussion' }).error);
  assert.strictEqual(room.game.phase, 'discuss');
  // 队长结束讨论 -> 投票
  const r = engine.act(room, leader.id, { type: 'endDiscussion' });
  assert.ok(!r.error, r.error);
  assert.strictEqual(room.game.phase, 'vote');
  // 投票阶段 tick 也不替真人投票
  assert.strictEqual(engine.tick(room, Date.now() + 3600 * 1000), false);
  assert.strictEqual(Object.keys(room.game.votes).length, 0);
});

test('否决后队长顺延下一位重新组队，否决计数保留', () => {
  const room = makeRoom(6);
  engine.act(room, room.hostId, { type: 'start' });
  room.players.forEach(p => engine.act(room, p.id, { type: 'nightAck' }));
  const firstLeaderIdx = room.game.leaderIdx;
  const firstLeader = room.players[firstLeaderIdx];
  const expectedNext = room.players[(firstLeaderIdx + 1) % room.players.length];
  assert.strictEqual(engine.project(room, room.hostId).game.nextLeaderId, expectedNext.id);
  const size = engine.questSize(room);
  engine.act(room, firstLeader.id, { type: 'propose', team: room.players.slice(0, size).map(p => p.id) });
  engine.act(room, room.hostId, { type: 'endDiscussion' });
  room.players.forEach(p => engine.act(room, p.id, { type: 'vote', approve: false }));
  assert.strictEqual(room.game.phase, 'voteReveal');
  assert.strictEqual(room.game.voteReveal.passed, false);
  // 揭晓不自动推进，非房主不能继续
  assert.strictEqual(engine.tick(room, Date.now() + 3600 * 1000), false);
  assert.strictEqual(room.game.phase, 'voteReveal');
  const nonHost = room.players.find(p => p.id !== room.hostId);
  assert.ok(engine.act(room, nonHost.id, { type: 'continue' }).error);
  // 房主继续 -> 队长顺延、否决计数=1、回到组队
  engine.act(room, room.hostId, { type: 'continue' });
  assert.strictEqual(room.game.phase, 'propose');
  assert.strictEqual(room.game.rejects, 1);
  assert.strictEqual(room.players[room.game.leaderIdx].id, expectedNext.id);
  assert.ok(room.game.log.some(l => l.text.includes('队长顺延至')));
  // 新队长可以重新组队开车
  const r = engine.act(room, expectedNext.id, { type: 'propose', team: room.players.slice(0, size).map(p => p.id) });
  assert.ok(!r.error, r.error);
  assert.strictEqual(room.game.phase, 'discuss');
});

test('暂停/继续：暂停时不能操作，机器人也不推进', () => {
  const room = makeRoom(5);
  engine.act(room, room.hostId, { type: 'start' });
  assert.ok(engine.act(room, room.players[1].id, { type: 'pause' }).error, '非房主不能暂停');
  engine.act(room, room.hostId, { type: 'pause' });
  assert.strictEqual(room.game.paused, true);
  assert.ok(engine.act(room, room.players[1].id, { type: 'nightAck' }).error);
  assert.strictEqual(engine.tick(room, Date.now() + 3600 * 1000), false);
  engine.act(room, room.hostId, { type: 'resume' });
  assert.strictEqual(room.game.paused, false);
  assert.ok(!engine.act(room, room.players[1].id, { type: 'nightAck' }).error);
});

function designatedRoom(n, roles, patch) {
  const room = makeRoom(n, patch);
  room.config.assignMode = 'designated';
  room.players.forEach((p, i) => { room.config.designated[p.id] = roles[i]; });
  const r = engine.act(room, room.hostId, { type: 'start' });
  assert.ok(!r.error, r.error);
  return room;
}
function seat(room, id) { return room.players.findIndex(p => p.id === id) + 1; }

test('夜晚手机信息：座位号+昵称+具体身份，奥伯伦互不可见，投影保密', () => {
  const roles = ['merlin', 'percival', 'arthur', 'loyal', 'loyal', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'];
  const room = designatedRoom(10, roles);
  const byRole = r => room.players[roles.indexOf(r)];
  // 梅林：看到刺客/莫甘娜/奥伯伦具体身份与座位，看不到莫德雷德
  const merlin = engine.nightInfo(room, byRole('merlin').id);
  assert.deepStrictEqual(merlin.sees.map(x => x.role).sort(), ['assassin', 'morgana', 'oberon']);
  for (const x of merlin.sees) {
    assert.strictEqual(x.seat, seat(room, x.id));
    assert.strictEqual(x.name, room.players[x.seat - 1].name);
    assert.ok(x.label.includes('坏人'));
  }
  assert.ok(!merlin.sees.some(x => x.role === 'mordred'));
  // 派西维尔：两名候选，不泄露具体对应
  const percival = engine.nightInfo(room, byRole('percival').id);
  assert.strictEqual(percival.sees.length, 2);
  assert.ok(percival.sees.every(x => x.role === null && x.label === '梅林或莫甘娜'));
  assert.ok(percival.note.includes('分不清谁是谁'));
  // 亚瑟：只看到莫德雷德
  const arthur = engine.nightInfo(room, byRole('arthur').id);
  assert.strictEqual(arthur.sees.length, 1);
  assert.strictEqual(arthur.sees[0].role, 'mordred');
  // 坏人同伴具体身份；奥伯伦不在名单
  const assassin = engine.nightInfo(room, byRole('assassin').id);
  assert.deepStrictEqual(assassin.sees.map(x => x.role).sort(), ['mordred', 'morgana']);
  // 奥伯伦：看不到队友，队友看不到他，梅林能看到他
  const oberon = engine.nightInfo(room, byRole('oberon').id);
  assert.strictEqual(oberon.sees.length, 0);
  assert.ok(oberon.note.includes('你是奥伯伦，你看不到坏人队友，他们也看不到你'));
  for (const r of ['assassin', 'morgana', 'mordred']) {
    assert.ok(!engine.nightInfo(room, byRole(r).id).sees.some(x => x.role === 'oberon'), `${r} 不应看到奥伯伦`);
  }
  assert.ok(merlin.sees.some(x => x.role === 'oberon'), '梅林应看到奥伯伦');
  // 忠臣看不见任何人
  assert.strictEqual(engine.nightInfo(room, byRole('loyal').id).sees.length, 0);
  // 投影保密：观战无夜晚信息；他人身份不下发
  const spec = engine.project(room, null);
  assert.strictEqual(spec.game.nightInfo, null);
  assert.ok(spec.players.every(p => p.role === null));
  const loyalView = engine.project(room, byRole('loyal').id);
  assert.strictEqual(loyalView.game.nightInfo.sees.length, 0);
  assert.ok(loyalView.players.every(p => p.id === byRole('loyal').id || p.role === null));
});

test('湖中仙女：非玩家令牌、默认7人开、三次交接、禁查旧持有人、结果保密且查当前阵营', () => {
  assert.strictEqual(engine.defaultConfig(6).lady, false);
  assert.strictEqual(engine.defaultConfig(7).lady, true);
  const roles = ['merlin', 'percival', 'arthur', 'loyal', 'morgana', 'assassin', 'oberon'];
  const room = designatedRoom(7, roles);
  const g = room.game;
  // 不占名额：角色池仍是7个玩家身份
  assert.strictEqual(Object.keys(g.roles).length, 7);
  const firstLeaderIdx = g.leaderIdx;
  const expectedHolder = room.players[(firstLeaderIdx - 1 + 7) % 7];
  assert.strictEqual(g.ladyHolder, expectedHolder.id, '首位队长右手边持有');
  assert.deepStrictEqual(g.ladyHistory, [expectedHolder.id]);
  const enterLady = (questIndex, results) => {
    g.phase = 'questReveal'; g.questIndex = questIndex; g.questResults = results.slice();
    const r = engine.act(room, room.hostId, { type: 'continue' });
    assert.ok(!r.error, r.error);
    assert.strictEqual(g.phase, 'lady');
  };
  // 第2个任务后第一次查验；把目标当前阵营手动翻转，验证查的是当前阵营
  enterLady(1, ['success', 'fail']);
  const holder1 = g.ladyHolder;
  const target1 = room.players.find(p => p.id !== holder1 && !g.ladyHistory.includes(p.id));
  const flipped = g.alignments[target1.id] === 'good' ? 'evil' : 'good';
  g.alignments[target1.id] = flipped;
  // 机器人持有人也只能选未持有者
  const botAct = botAction(room, holder1);
  assert.strictEqual(botAct.type, 'ladyCheck');
  assert.ok(!g.ladyHistory.includes(botAct.target));
  let r = engine.act(room, holder1, { type: 'ladyCheck', target: target1.id });
  assert.ok(!r.error, r.error);
  assert.strictEqual(g.ladyHolder, target1.id);
  assert.strictEqual(g.ladyChecks, 1);
  assert.deepStrictEqual(g.ladyHistory, [holder1, target1.id]);
  // 结果只在查验者投影里
  const holderView = engine.project(room, holder1);
  assert.strictEqual(holderView.game.privateInfo.ladyResult.alignment, flipped);
  assert.strictEqual(holderView.game.privateInfo.ladyResult.targetSeat, seat(room, target1.id));
  for (const p of room.players) {
    if (p.id === holder1) continue;
    const v = engine.project(room, p.id);
    assert.ok(!v.game.privateInfo || !v.game.privateInfo.ladyResult, '查验结果不应泄露给他人');
    assert.deepStrictEqual(v.game.ladyHistory, [holder1, target1.id], '持有顺序公开');
  }
  assert.strictEqual(engine.project(room, null).game.privateInfo, null);
  // 第3个任务后：不能查旧持有人
  g.alignments[target1.id] = flipped === 'good' ? 'evil' : 'good'; // 还原，避免影响后续判断
  enterLady(2, ['success', 'fail', 'success']);
  assert.strictEqual(g.ladyHolder, target1.id);
  r = engine.act(room, target1.id, { type: 'ladyCheck', target: holder1 });
  assert.ok(r.error && r.error.includes('曾经持有'));
  const target2 = room.players.find(p => p.id !== target1.id && !g.ladyHistory.includes(p.id));
  r = engine.act(room, target1.id, { type: 'ladyCheck', target: target2.id });
  assert.ok(!r.error, r.error);
  // 第4个任务后第三次
  enterLady(3, ['success', 'fail', 'success', 'fail']);
  const holder3 = g.ladyHolder;
  const target3 = room.players.find(p => p.id !== holder3 && !g.ladyHistory.includes(p.id));
  r = engine.act(room, holder3, { type: 'ladyCheck', target: target3.id });
  assert.ok(!r.error, r.error);
  assert.strictEqual(g.ladyChecks, 3);
  assert.strictEqual(g.ladyHistory.length, 4);
  assert.strictEqual(g.phase, 'propose');
  assert.strictEqual(g.questIndex, 4);
  // 游戏已分胜负时不再查验
  const room2 = designatedRoom(7, roles);
  room2.game.phase = 'questReveal'; room2.game.questIndex = 2;
  room2.game.questResults = ['fail', 'fail', 'fail'];
  engine.act(room2, room2.hostId, { type: 'continue' });
  assert.strictEqual(room2.game.phase, 'ended');
  // 小人数可手动开启
  const room3 = designatedRoom(5, ['merlin', 'percival', 'arthur', 'morgana', 'assassin'], { lady: true });
  assert.ok(room3.game.ladyHolder);
});

test('兰斯洛特转换：忠诚牌2转换3不变、翻牌互换/不变、夜晚名单固定、出牌按当前阵营', () => {
  const roles = ['merlin', 'percival', 'arthur', 'loyal', 'loyal', 'loyal', 'lancelotBlue', 'morgana', 'assassin', 'mordred', 'lancelotRed'];
  const room = designatedRoom(11, roles, { lady: false, lancelotMode: 'switch' });
  const g = room.game;
  assert.deepStrictEqual(g.switchDeck.slice().sort(), [false, false, false, true, true]);
  const blue = room.players[6], red = room.players[10], merlin = room.players[0], assassin = room.players[8];
  assert.strictEqual(g.alignments[blue.id], 'good');
  assert.strictEqual(g.alignments[red.id], 'evil');
  // 互认
  const blueInfo0 = engine.nightInfo(room, blue.id);
  assert.strictEqual(blueInfo0.lancelot.otherId, red.id);
  assert.strictEqual(blueInfo0.lancelot.otherSeat, 11);
  g.switchDeck = [true, false, true, false, false];
  const advance = (questIndex, results) => {
    g.phase = 'questReveal'; g.questIndex = questIndex; g.questResults = results.slice();
    const r = engine.act(room, room.hostId, { type: 'continue' });
    assert.ok(!r.error, r.error);
    assert.strictEqual(g.phase, 'propose');
  };
  // 第3个任务前翻到转换：互换
  advance(1, ['success', 'fail']);
  assert.strictEqual(g.questIndex, 2);
  assert.deepStrictEqual(g.switchRevealed, [true]);
  assert.strictEqual(g.alignments[blue.id], 'evil');
  assert.strictEqual(g.alignments[red.id], 'good');
  assert.ok(g.log.some(l => l.text.includes('忠诚牌') && l.text.includes('转换')));
  // 夜晚名单固定：梅林仍看到红兰斯洛特（初始坏人），看不到蓝；坏人同伴名单不变
  const merlinInfo = engine.nightInfo(room, merlin.id);
  assert.ok(merlinInfo.sees.some(x => x.id === red.id && x.role === 'lancelotRed'));
  assert.ok(!merlinInfo.sees.some(x => x.id === blue.id));
  const assassinInfo = engine.nightInfo(room, assassin.id);
  assert.ok(assassinInfo.sees.some(x => x.id === red.id));
  assert.ok(!assassinInfo.sees.some(x => x.id === blue.id));
  // 本人私密当前阵营与出牌限制
  const blueInfo = engine.nightInfo(room, blue.id);
  assert.strictEqual(blueInfo.initialAlignment, 'good');
  assert.strictEqual(blueInfo.currentAlignment, 'evil');
  assert.ok(blueInfo.questCardRule.includes('可以出成功牌，也可以出失败牌'));
  assert.strictEqual(engine.project(room, blue.id).game.canFail, true);
  assert.strictEqual(engine.project(room, red.id).game.canFail, false);
  // 出牌：当前坏人蓝可失败，当前好人红不能失败
  g.phase = 'quest'; g.proposal = [blue.id, red.id]; g.questCards = {};
  assert.ok(engine.act(room, red.id, { type: 'questCard', success: false }).error);
  assert.ok(!engine.act(room, blue.id, { type: 'questCard', success: false }).error);
  // 第4个任务前翻到不变
  advance(2, ['success', 'fail', 'success']);
  assert.deepStrictEqual(g.switchRevealed, [true, false]);
  assert.strictEqual(g.alignments[blue.id], 'evil');
  // 第5个任务前再转换：换回
  advance(3, ['success', 'fail', 'success', 'fail']);
  assert.deepStrictEqual(g.switchRevealed, [true, false, true]);
  assert.strictEqual(g.alignments[blue.id], 'good');
  assert.strictEqual(g.alignments[red.id], 'evil');
  // 公开投影只有翻牌结果与剩余牌堆构成，不公开谁是兰斯洛特
  const view = engine.project(room, null);
  assert.strictEqual(view.game.lancelotSwitch.remainingSwitch, 0);
  assert.strictEqual(view.game.lancelotSwitch.remainingStay, 2);
  assert.ok(view.players.every(p => p.role === null));
});
