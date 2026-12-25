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
  assert.strictEqual(info.sees[0].label, '莫德雷德');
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
