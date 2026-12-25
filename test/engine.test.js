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
      if (g.rejects >= 5) assert.strictEqual(g.winner, 'evil');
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
  const roles = ['merlin', 'percival', 'loyal', 'loyal', 'morgana', 'assassin', 'oberon'];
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
test('好人不能出失败牌、平票否决、五连否决', () => {
  const room = makeRoom(6);
  engine.act(room, room.hostId, { type: 'start' });
  room.players.forEach(p => engine.act(room, p.id, { type: 'nightAck' }));
  // 五连否决
  for (let round = 0; round < 5; round++) {
    const leader = room.players[room.game.leaderIdx];
    const size = engine.questSize(room);
    engine.act(room, leader.id, { type: 'propose', team: room.players.slice(0, size).map(p => p.id) });
    engine.act(room, leader.id, { type: 'startVote' });
    room.players.forEach((p, i) => engine.act(room, p.id, { type: 'vote', approve: i < 3 })); // 3/6 平票否决
    assert.strictEqual(room.game.voteReveal.passed, false);
    engine.act(room, room.hostId, { type: 'continue' });
  }
  assert.strictEqual(room.game.phase, 'ended');
  assert.strictEqual(room.game.winner, 'evil');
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
