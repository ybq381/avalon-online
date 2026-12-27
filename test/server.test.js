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

test('语音信令：同房间转发、presence、跨房间不转发、离开清理', async () => {
  const a = client(); await a.open();
  a.send({ type: 'create', name: '房主', avatar: '🦁' });
  const ja = await a.waitFor(m => m.type === 'joined');
  const b = client(); await b.open();
  b.send({ type: 'join', code: ja.code, name: '朋友', avatar: '🐺' });
  const jb = await b.waitFor(m => m.type === 'joined');
  // presence：默认听筒开、麦克风关
  const peers = await a.waitFor(m => m.type === 'voice-peers' && m.peers.length === 2);
  assert.ok(peers.peers.every(p => p.micOn === false && p.listening === true));
  // 开麦状态广播
  a.send({ type: 'voice-state', micOn: true, listening: true, speaking: true });
  const peers2 = await b.waitFor(m => m.type === 'voice-peers' && m.peers.some(p => p.playerId === ja.playerId && p.micOn && p.speaking));
  assert.ok(peers2);
  // offer 信令转发给目标
  a.send({ type: 'voice-signal', to: jb.playerId, kind: 'offer', data: { type: 'offer', sdp: 'fake-sdp' } });
  const sig = await b.waitFor(m => m.type === 'voice-signal');
  assert.strictEqual(sig.from, ja.playerId);
  assert.strictEqual(sig.kind, 'offer');
  assert.strictEqual(sig.data.sdp, 'fake-sdp');
  // 跨房间：另一个房间的人给本房间玩家发信令应被拒/不转发
  const c = client(); await c.open();
  c.send({ type: 'create', name: '外人', avatar: '🦊' });
  await c.waitFor(m => m.type === 'joined');
  c.send({ type: 'voice-signal', to: jb.playerId, kind: 'offer', data: { type: 'offer', sdp: 'evil' } });
  const err = await c.waitFor(m => m.type === 'error');
  assert.ok(err.error.includes('不在房间'));
  // 离开清理：b 收到 peer-left
  a.send({ type: 'leave' });
  const left = await b.waitFor(m => m.type === 'voice-peer-left');
  assert.strictEqual(left.playerId, ja.playerId);
  a.ws.close(); b.ws.close(); c.ws.close();
});

test('首页底部常驻说话/听筒按钮，voice-bar 不 hidden 且无倒计时文案', async () => {
  const home = await (await fetch(`http://localhost:${port}/`)).text();
  assert.ok(home.includes('id="voice-bar"'));
  assert.ok(!home.includes('id="voice-bar" class="hidden"'));
  assert.ok(home.includes('btn-talk') && home.includes('🎙️ 说话'));
  assert.ok(home.includes('btn-listen') && home.includes('听筒'));
  assert.ok(home.includes('先创建或加入房间再开麦'));
  const voiceJs = await (await fetch(`http://localhost:${port}/voice.js`)).text();
  assert.ok(voiceJs.includes('RTCPeerConnection'));
  assert.ok(voiceJs.includes('麦克风权限被拒绝'));
  assert.ok(voiceJs.includes("bar.classList.remove('hidden')"));
  assert.ok(!voiceJs.includes("bar.classList.toggle('hidden', !joined)"));
  assert.ok(voiceJs.includes('先创建或加入房间再开麦'));
  const css = await (await fetch(`http://localhost:${port}/style.css`)).text();
  assert.ok(css.includes('#voice-bar{display:flex!important;z-index:80'));
});

test('页面使用湖中仙女名称与圆桌主题，奥伯伦说明明确', async () => {
  const home = await (await fetch(`http://localhost:${port}/`)).text();
  assert.ok(home.includes('湖中仙女是非玩家角色'));
  assert.ok(!home.includes('湖上夫人'));
  assert.ok(home.includes('奥伯伦'));
  const app = await (await fetch(`http://localhost:${port}/app.js`)).text();
  assert.ok(app.includes('湖中仙女'));
  assert.ok(!app.includes('湖上夫人'));
  const css = await (await fetch(`http://localhost:${port}/style.css`)).text();
  assert.ok(css.includes('亚瑟王圆桌骑士主题'));
  assert.ok(css.includes('.lady-token'));
  const audio = await (await fetch(`http://localhost:${port}/audio.js`)).text();
  assert.ok(audio.includes('switch:') && audio.includes('lady:'));
});

test('页面含公开记录复盘与连接重连提示，房主误触有确认', async () => {
  const home = await (await fetch(`http://localhost:${port}/`)).text();
  assert.ok(home.includes('公开记录（投票与任务复盘）'));
  assert.ok(home.includes('conn-banner'));
  const appJs = await (await fetch(`http://localhost:${port}/app.js`)).text();
  assert.ok(appJs.includes('renderHistory'));
  assert.ok(appJs.includes('自动重连回你的座位'));
  assert.ok(appJs.includes('掉线等待重连'));
  assert.ok(appJs.includes('强制推进会跳过当前阶段'));
  assert.ok(appJs.includes('确定出失败牌'));
});

test('页面含当前等谁、建议发言顺序与身份自动藏起', async () => {
  const appJs = await (await fetch(`http://localhost:${port}/app.js`)).text();
  assert.ok(appJs.includes('建议发言顺序（可自由聊，不限时）'));
  assert.ok(appJs.includes('还没投票'));
  assert.ok(appJs.includes('还没出牌的队员'));
  assert.ok(appJs.includes('等刺客选择目标（不公开是谁）'));
  assert.ok(appJs.includes('切到后台会自动藏起身份'));
  assert.ok(appJs.includes("document.addEventListener('visibilitychange'"));
  // 湖中仙女保密结果只在身份展开时显示，藏起分支不带 lady
  assert.ok(!appJs.includes('id="id-show">查看身份</button>${lady}'));
});
