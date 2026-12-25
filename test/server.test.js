'use strict';
process.env.BOT_DELAY_MS = '30';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');
const { server } = require('../src/server');

let port;
before(async () => { await new Promise(r => server.listen(0, r)); port = server.address().port; });
after(() => server.close());

function client() {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const queue = [];
  const waiters = [];
  ws.on('message', raw => {
    const msg = JSON.parse(raw);
    const w = waiters.findIndex(x => x.pred(msg));
    if (w >= 0) waiters.splice(w, 1)[0].resolve(msg);
    else queue.push(msg);
  });
  return {
    ws,
    open: () => new Promise(r => ws.on('open', r)),
    send: obj => ws.send(JSON.stringify(obj)),
    waitFor: pred => new Promise((resolve, reject) => {
      const i = queue.findIndex(pred);
      if (i >= 0) return resolve(queue.splice(i, 1)[0]);
      const timer = setTimeout(() => reject(new Error('等待消息超时')), 8000);
      waiters.push({ pred, resolve: m => { clearTimeout(timer); resolve(m); } });
    }),
  };
}

test('健康检查与首页', async () => {
  const health = await (await fetch(`http://localhost:${port}/healthz`)).json();
  assert.strictEqual(health.ok, true);
  const home = await (await fetch(`http://localhost:${port}/`)).text();
  assert.ok(home.includes('阿瓦隆'));
  const audio = await fetch(`http://localhost:${port}/audio/narration/welcome.mp3`);
  assert.strictEqual(audio.status, 200);
});

test('建房、加入、机器人补位、开局、断线重连', async () => {
  const a = client(); await a.open();
  a.send({ type: 'create', name: '房主', avatar: '🦁' });
  const joined = await a.waitFor(m => m.type === 'joined');
  assert.ok(joined.code && joined.token);
  const b = client(); await b.open();
  b.send({ type: 'join', code: joined.code, name: '朋友', avatar: '🐺' });
  const joinedB = await b.waitFor(m => m.type === 'joined');
  assert.ok(joinedB.playerId);
  // 目标5人，补机器人
  a.send({ type: 'action', action: { type: 'config', config: { targetPlayers: 5 } } });
  await a.waitFor(m => m.type === 'state' && m.state.config.targetPlayers === 5);
  a.send({ type: 'fillBots' });
  const full = await a.waitFor(m => m.type === 'state' && m.state.players.length === 5);
  assert.strictEqual(full.state.configErrors.length, 0);
  a.send({ type: 'action', action: { type: 'start' } });
  const started = await a.waitFor(m => m.type === 'state' && m.state.game && m.state.game.phase === 'night');
  assert.ok(started.state.game.yourRole, '应看到自己的身份');
  assert.ok(started.state.players.every(p => p.id === joined.playerId || p.role === null), '他人身份保密');
  // 聊天
  b.send({ type: 'chat', text: '我是好人' });
  await a.waitFor(m => m.type === 'state' && m.state.chat.some(c => c.text === '我是好人'));
  // 断线重连恢复身份
  a.ws.close();
  await new Promise(r => setTimeout(r, 200));
  const a2 = client(); await a2.open();
  a2.send({ type: 'join', code: joined.code, playerId: joined.playerId, token: joined.token });
  const re = await a2.waitFor(m => m.type === 'joined');
  assert.strictEqual(re.reconnected, true);
  const state2 = await a2.waitFor(m => m.type === 'state' && m.state.game);
  assert.strictEqual(state2.state.game.yourRole, started.state.game.yourRole);
  // 伪造令牌被拒（转为观战或新玩家，不应拿到原身份）
  const evil = client(); await evil.open();
  evil.send({ type: 'join', code: joined.code, playerId: joined.playerId, token: 'forged', name: '冒充者' });
  const evilJoined = await evil.waitFor(m => m.type === 'joined');
  assert.notStrictEqual(evilJoined.playerId, joined.playerId);
  a2.ws.close(); b.ws.close(); evil.ws.close();
});
