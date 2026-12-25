'use strict';
/* 独立部署服务器：HTTP 托管前端 + WebSocket 实时对局。内存房间，单实例即可。 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const engine = require('./engine');
const { botAction } = require('./bots');

const PORT = process.env.PORT || 3000;
const BOT_DELAY = Number(process.env.BOT_DELAY_MS || 900);
const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mp3': 'audio/mpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json' };

const rooms = new Map(); // code -> room
const clients = new Map(); // ws -> {roomCode, playerId, spectatorId}
const roomTimers = new Map();

function hashToken(t) { return crypto.createHash('sha256').update(String(t)).digest('hex'); }
function newCode() {
  let code;
  do { code = String(Math.floor(100000 + Math.random() * 900000)); } while (rooms.has(code));
  return code;
}
const BOT_NAMES = ['兰斯', '高文', '加雷斯', '鲍斯', '帕西', '崔斯坦', '伊索德', '莫德', '加拉哈德', '贝德维尔', '凯伊', '尤瑟'];
const BOT_AVATARS = ['🦁', '🐺', '🦅', '🐻', '🦊', '🐴', '🦉', '🐗', '🦌', '🐯', '🦄', '🐲'];

function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function broadcast(room) {
  room.lastActive = Date.now();
  for (const [ws, c] of clients) {
    if (c.roomCode !== room.code) continue;
    send(ws, { type: 'state', state: engine.project(room, c.playerId || null) });
  }
  schedule(room);
}
function schedule(room) {
  clearTimeout(roomTimers.get(room.code));
  const g = room.game;
  if (!g) return;
  let delay = null;
  // 揭晓阶段自动推进
  if (g.phase === 'voteReveal' || g.phase === 'questReveal') delay = 4500;
  // 讨论倒计时
  else if (g.phase === 'discuss' && g.phaseEndsAt) delay = Math.max(0, g.phaseEndsAt - Date.now());
  // 机器人行动
  const botPending = room.players.some(p => p.bot && botAction(room, p.id));
  if (botPending) delay = delay === null ? BOT_DELAY : Math.min(delay, BOT_DELAY);
  if (delay === null) return;
  roomTimers.set(room.code, setTimeout(() => {
    if (!rooms.has(room.code)) return;
    const gg = room.game; if (!gg) return;
    if ((gg.phase === 'voteReveal' || gg.phase === 'questReveal') && delay >= 4000) {
      engine.timeout(room);
    } else if (gg.phase === 'discuss' && gg.phaseEndsAt && Date.now() >= gg.phaseEndsAt) {
      engine.timeout(room);
    } else {
      // 每个机器人依次行动一小步，制造自然节奏
      for (const p of room.players) {
        if (!p.bot) continue;
        const a = botAction(room, p.id);
        if (a) { engine.act(room, p.id, a); break; }
      }
    }
    broadcast(room);
  }, delay));
}
function addBot(room) {
  const used = new Set(room.players.map(p => p.name));
  const name = BOT_NAMES.find(n => !used.has(n)) || ('机器人' + room.players.length);
  const avatar = BOT_AVATARS[room.players.length % BOT_AVATARS.length];
  return engine.addPlayer(room, { name, avatar, bot: true });
}
function handleMessage(ws, msg) {
  const c = clients.get(ws) || {};
  const room = c.roomCode ? rooms.get(c.roomCode) : null;
  const fail = error => send(ws, { type: 'error', error });
  switch (msg.type) {
    case 'create': {
      const code = newCode();
      const r = engine.createRoom(code);
      const { player, error } = engine.addPlayer(r, { name: msg.name, avatar: msg.avatar });
      if (error) return fail(error);
      const token = crypto.randomBytes(24).toString('hex');
      player.tokenHash = hashToken(token);
      rooms.set(code, r);
      clients.set(ws, { roomCode: code, playerId: player.id });
      send(ws, { type: 'joined', code, playerId: player.id, token });
      broadcast(r);
      return;
    }
    case 'join': {
      const r = rooms.get(String(msg.code || ''));
      if (!r) return fail('房间不存在，检查一下房间号');
      // 断线重连
      if (msg.playerId && msg.token) {
        const p = engine.playerById(r, msg.playerId);
        if (p && p.tokenHash === hashToken(msg.token)) {
          p.connected = true;
          clients.set(ws, { roomCode: r.code, playerId: p.id });
          send(ws, { type: 'joined', code: r.code, playerId: p.id, token: msg.token, reconnected: true });
          broadcast(r);
          return;
        }
      }
      if (msg.spectate || (r.game && r.game.phase !== 'ended')) {
        const sid = engine.uid('s');
        r.spectators.push({ id: sid, name: String(msg.name || '观众').slice(0, 16) });
        clients.set(ws, { roomCode: r.code, spectatorId: sid });
        send(ws, { type: 'joined', code: r.code, spectator: true });
        broadcast(r);
        return;
      }
      const { player, error } = engine.addPlayer(r, { name: msg.name, avatar: msg.avatar });
      if (error) return fail(error);
      const token = crypto.randomBytes(24).toString('hex');
      player.tokenHash = hashToken(token);
      clients.set(ws, { roomCode: r.code, playerId: player.id });
      send(ws, { type: 'joined', code: r.code, playerId: player.id, token });
      broadcast(r);
      return;
    }
    case 'addBot': {
      if (!room || room.hostId !== c.playerId) return fail('只有房主能加机器人');
      if (room.game && room.game.phase !== 'ended') return fail('游戏进行中不能加机器人');
      const { error } = addBot(room);
      if (error) return fail(error);
      broadcast(room); return;
    }
    case 'fillBots': {
      if (!room || room.hostId !== c.playerId) return fail('只有房主能补机器人');
      if (room.game && room.game.phase !== 'ended') return fail('游戏进行中不能补机器人');
      while (room.players.length < room.config.targetPlayers) {
        const { error } = addBot(room);
        if (error) break;
      }
      broadcast(room); return;
    }
    case 'chat': {
      if (!room) return fail('还没进房间');
      const text = String(msg.text || '').slice(0, 200).trim();
      if (!text) return;
      const p = c.playerId ? engine.playerById(room, c.playerId) : null;
      const spec = c.spectatorId ? room.spectators.find(s => s.id === c.spectatorId) : null;
      room.chat.push({ t: Date.now(), from: p ? p.name : (spec ? spec.name + '（观战）' : '观众'), avatar: p ? p.avatar : '👀', text, emote: !!msg.emote });
      if (room.chat.length > 300) room.chat.splice(0, room.chat.length - 300);
      broadcast(room); return;
    }
    case 'action': {
      if (!room || !c.playerId) return fail('观战不能操作');
      const res = engine.act(room, c.playerId, msg.action || {});
      if (res.error) return fail(res.error);
      broadcast(room); return;
    }
    case 'leave': {
      if (!room) return;
      if (c.playerId && (!room.game || room.game.phase === 'ended')) {
        const idx = room.players.findIndex(p => p.id === c.playerId);
        if (idx >= 0) room.players.splice(idx, 1);
        if (room.hostId === c.playerId) {
          const next = room.players.find(p => !p.bot) || room.players[0];
          room.hostId = next ? next.id : null;
        }
      } else if (c.playerId) {
        const p = engine.playerById(room, c.playerId);
        if (p) p.connected = false;
      }
      if (c.spectatorId) room.spectators = room.spectators.filter(s => s.id !== c.spectatorId);
      clients.delete(ws);
      if (room.players.length === 0) { rooms.delete(room.code); clearTimeout(roomTimers.get(room.code)); }
      else broadcast(room);
      send(ws, { type: 'left' });
      return;
    }
    default: return fail('未知消息');
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptime: process.uptime() }));
  }
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  file = path.normalize(path.join(PUBLIC, file));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': file.endsWith('.mp3') ? 'public, max-age=86400' : 'no-cache' });
    res.end(data);
  });
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
wss.on('connection', ws => {
  let windowStart = Date.now(), count = 0;
  ws.on('message', raw => {
    const now = Date.now();
    if (now - windowStart > 10000) { windowStart = now; count = 0; }
    if (++count > 120) return send(ws, { type: 'error', error: '操作太频繁，慢一点' });
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    try { handleMessage(ws, msg); } catch (e) { send(ws, { type: 'error', error: '服务器处理失败：' + e.message }); }
  });
  ws.on('close', () => {
    const c = clients.get(ws);
    clients.delete(ws);
    if (!c || !c.roomCode) return;
    const room = rooms.get(c.roomCode);
    if (!room) return;
    if (c.playerId) {
      const p = engine.playerById(room, c.playerId);
      // 还有其他连接用同一身份则不算掉线
      const still = [...clients.values()].some(x => x.roomCode === c.roomCode && x.playerId === c.playerId);
      if (p && !still) p.connected = false;
    }
    if (c.spectatorId) room.spectators = room.spectators.filter(s => s.id !== c.spectatorId);
    broadcast(room);
  });
});
// 清理空闲房间（2小时无活动）
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.lastActive > 2 * 3600 * 1000 && room.players.every(p => !p.connected || p.bot)) {
      rooms.delete(code); clearTimeout(roomTimers.get(code));
    }
  }
}, 10 * 60 * 1000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`Avalon server listening on http://localhost:${PORT}`));
}
module.exports = { server, rooms };
