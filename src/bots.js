'use strict';
/* 机器人决策：只使用自己身份能看到的信息（夜晚信息+公开历史），带简单嫌疑推理。 */
const { ROLES, nightInfo, questSize, shuffle } = require('./engine');

function suspicion(room, botId) {
  // 从公开历史推断每个人的嫌疑分：失败任务队员加分，投反对票给成功队伍加分等
  const score = {};
  room.players.forEach(p => { score[p.id] = 0; });
  const g = room.game;
  for (const h of g.history) {
    if (h.type === 'quest') {
      if (!h.success) h.team.forEach(id => { score[id] += 2 + h.fails; });
      else h.team.forEach(id => { score[id] -= 1; });
    }
    if (h.type === 'vote' && h.passed) {
      // 队伍后来任务失败时，赞成票更可疑（粗略）
    }
  }
  // 自己知道的坏人嫌疑拉满、已知好人拉低
  const info = nightInfo(room, botId);
  const switchParity = (g.switchRevealed || []).filter(Boolean).length % 2;
  if (info) for (const s of info.sees) {
    if (s.role === 'lancelotRed' || s.role === 'lancelotBlue') {
      // 兰斯洛特当前阵营由公开翻牌次数决定：转换奇数次则与初始相反。
      const initialEvil = s.role === 'lancelotRed';
      const currentlyEvil = switchParity ? !initialEvil : initialEvil;
      score[s.id] += currentlyEvil ? 100 : -50;
    } else if (s.label.includes('坏人')) score[s.id] += 100;
  }
  // 兰斯洛特机器人知道对方当前阵营与自己相反（互认信息），不靠夜晚固定名单猜。
  if (info && info.lancelot) {
    score[info.lancelot.otherId] = info.lancelot.otherCurrentAlignment === 'evil' ? 100 : -50;
  }
  score[botId] = -100;
  return score;
}
function pickTeam(room, botId) {
  const g = room.game;
  const size = questSize(room);
  const mySide = g.alignments[botId];
  const score = suspicion(room, botId);
  const others = room.players.map(p => p.id).filter(id => id !== botId);
  let ordered;
  if (mySide === 'evil') {
    // 坏人队长：带上自己 + 尽量混入一名同伴，其余选低嫌疑好人掩护
    const info = nightInfo(room, botId);
    const mates = info ? info.sees.filter(s => s.label.includes('坏人')).map(s => s.id) : [];
    const rest = shuffle(others.filter(id => !mates.includes(id)))
      .sort((a, b) => score[a] - score[b]);
    ordered = [...shuffle(mates).slice(0, Math.random() < 0.75 ? 1 : 0), ...rest];
  } else {
    ordered = others.sort((a, b) => score[a] - score[b] + (Math.random() - 0.5) * 2);
  }
  return [botId, ...ordered].slice(0, size);
}
function botAction(room, botId) {
  const g = room.game;
  if (!g) return null;
  const leaderId = room.players[g.leaderIdx].id;
  switch (g.phase) {
    case 'night':
      return g.nightAck[botId] ? null : { type: 'nightAck' };
    case 'propose':
      return leaderId === botId ? { type: 'propose', team: pickTeam(room, botId) } : null;
    case 'discuss':
      return null; // 讨论不限时：等房主或队长结束讨论，机器人不抢推
    case 'vote': {
      if (botId in g.votes) return null;
      const score = suspicion(room, botId);
      const mySide = g.alignments[botId];
      const teamHasKnownEvil = g.proposal.some(id => score[id] >= 100 && id !== botId);
      const teamSuspicion = g.proposal.reduce((s, id) => s + Math.max(0, Math.min(score[id], 10)), 0);
      let approve;
      if (mySide === 'evil') {
        const info = nightInfo(room, botId);
        const mates = info ? info.sees.filter(s => s.label.includes('坏人') && score[s.id] >= 100).map(s => s.id) : [];
        const hasMate = g.proposal.some(id => id === botId || mates.includes(id));
        approve = hasMate ? Math.random() < 0.9 : Math.random() < 0.35;
      } else if (teamHasKnownEvil) {
        approve = Math.random() < 0.08; // 梅林偶尔放行避免暴露
      } else {
        approve = Math.random() < Math.max(0.25, 0.9 - teamSuspicion * 0.08 - g.rejects * -0.12);
        if (g.rejects >= 2) approve = Math.random() < 0.8; // 再否决就轮到第4位强制发车，好人更倾向放行
      }
      return { type: 'vote', approve };
    }
    case 'voteReveal':
    case 'questReveal':
      return null; // 揭晓停留看清结果，等房主继续，机器人不抢推
    case 'quest': {
      if (!g.proposal.includes(botId) || botId in g.questCards) return null;
      if (g.alignments[botId] === 'good') return { type: 'questCard', success: true };
      // 坏人前期偶尔藏一手
      const failProb = g.questIndex === 0 ? 0.55 : 0.85;
      return { type: 'questCard', success: Math.random() >= failProb };
    }
    case 'lady': {
      if (g.ladyHolder !== botId) return null;
      const score = suspicion(room, botId);
      const candidates = room.players
        .filter(p => p.id !== botId && !(g.ladyHistory || g.ladyUsedBy || []).includes(p.id))
        .sort((a, b) => score[b.id] - score[a.id]);
      return candidates.length ? { type: 'ladyCheck', target: candidates[0].id } : null;
    }
    case 'assassination': {
      if (g.roles[botId] !== 'assassin') return null;
      const info = nightInfo(room, botId);
      const score = suspicion(room, botId);
      const mates = new Set(info ? info.sees.filter(s => score[s.id] >= 100).map(s => s.id) : []);
      // 猜最像“知道太多”的好人：低嫌疑但总在成功队伍里
      const candidates = room.players.filter(p => p.id !== botId && !mates.has(p.id) && g.roles[p.id] !== 'oberon');
      const pool = candidates.length ? candidates : room.players.filter(p => p.id !== botId);
      pool.sort((a, b) => score[a.id] - score[b.id]);
      const pick = pool[Math.floor(Math.random() * Math.min(3, pool.length))];
      return { type: 'assassinate', target: pick.id };
    }
    default: return null;
  }
}
module.exports = { botAction, suspicion };
