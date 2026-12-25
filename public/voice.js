'use strict';
/* 语音聊天：WebRTC mesh 点对点音频，现有 WebSocket 只做信令。
   默认听筒开、麦克风关。只传输已开麦玩家的音频（关麦时 replaceTrack(null) 停发）。
   公共 STUN 穿透；没有 TURN，个别严格 NAT/公司网络可能连不上（页面有提示）。 */
const AvalonVoice = (() => {
  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];
  let sendFn = null, toastFn = null;
  let myId = null, joined = false, spectator = false;
  let micOn = false, listening = true, speaking = false, micTested = false;
  let localStream = null, localTrack = null;
  let peers = new Map(); // playerId -> {pc, audio, sender, makingOffer, ignoreOffer, polite, analyser, speaking}
  let peerInfo = new Map(); // playerId -> presence
  let audioCtx = null;
  const speakingIds = new Set();

  const $ = id => document.getElementById(id);
  function ensureCtx() {
    if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  function sendState() {
    if (sendFn && joined && !spectator) sendFn({ type: 'voice-state', micOn, listening, speaking });
  }
  function duck() {
    const active = micOn || [...peers.values()].some(p => p.speaking);
    if (window.AvalonAudio && AvalonAudio.setVoiceChatDuck) AvalonAudio.setVoiceChatDuck(active);
  }
  function renderBar() {
    const bar = $('voice-bar'); if (!bar) return;
    // 语音栏从首页起常驻显示，不能等进房间后才出现。
    bar.classList.remove('hidden');
    const talk = $('btn-talk'), listen = $('btn-listen'), status = $('voice-status');
    if (talk) {
      talk.classList.toggle('on', micOn);
      talk.disabled = false;
      talk.innerHTML = spectator ? '🎙️ 观战不能说话' : micOn ? '🎙️ 说话中（点按关麦）' : '🎙️ 说话';
    }
    if (listen) {
      listen.classList.toggle('on', listening);
      listen.innerHTML = listening ? '🔊 听筒开' : '🔇 听筒关';
    }
    if (status) {
      const names = [...speakingIds].map(id => (peerInfo.get(id) || {}).name || (id === myId ? '我' : '玩家'));
      status.textContent = names.length
        ? `正在说话：${names.join('、')}`
        : !joined
          ? (micTested
            ? '麦克风权限正常。先创建或加入房间，进房间后再点「说话」开麦。'
            : '先创建或加入房间再开麦；也可以点「说话」先测试麦克风权限。')
          : spectator
            ? (listening ? '观战中：听筒已开，可以听玩家说话。' : '观战中：听筒已关。')
            : (micOn ? '麦克风已开，大家能听见你。建议戴耳机防回声。'
              : listening ? '听筒已开，点「说话」开麦。建议戴耳机。' : '听筒已关，听不到其他玩家。');
    }
    // 座位高亮
    document.querySelectorAll('.seat').forEach(el => {
      el.classList.toggle('speaking', speakingIds.has(el.dataset.pid));
    });
    duck();
  }
  function setSpeaking(id, on) {
    const had = speakingIds.has(id);
    if (on) speakingIds.add(id); else speakingIds.delete(id);
    if (had !== on) renderBar();
  }

  /* ---------- 麦克风 ---------- */
  async function ensureMicStream() {
    if (localStream && localTrack && localTrack.readyState === 'live') return localStream;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw Object.assign(new Error('unsupported'), { name: 'NotSupportedError' });
    }
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    localTrack = localStream.getAudioTracks()[0];
    watchLevel(localStream, level => {
      const on = micOn && level > 0.035;
      if (on !== speaking) { speaking = on; setSpeaking(myId, on); sendState(); }
    });
    return localStream;
  }
  function micErrorMessage(e) {
    return e && e.name === 'NotAllowedError'
      ? '麦克风权限被拒绝：请在浏览器地址栏的权限设置里允许麦克风，再点「说话」。'
      : e && e.name === 'NotFoundError'
        ? '没找到麦克风设备，检查一下耳机/麦克风再试。'
        : '打不开麦克风：请用 HTTPS 打开页面，并允许浏览器使用麦克风。';
  }
  async function toggleMic() {
    ensureCtx();
    if (!joined) {
      // 首页就能看到按钮：先申请权限测试，但不假装已经开麦聊天。
      try {
        await ensureMicStream();
        micTested = true;
        if (localTrack) localTrack.enabled = false;
        renderBar();
        toastFn && toastFn('麦克风权限正常。先创建或加入房间再开麦');
      } catch (e) {
        micTested = false;
        const msg = micErrorMessage(e);
        toastFn && toastFn(msg);
        const status = $('voice-status'); if (status) status.textContent = msg;
      }
      return;
    }
    if (spectator) { toastFn && toastFn('观战不能说话，进房间入座后才能开麦'); return; }
    if (micOn) {
      micOn = false; speaking = false; setSpeaking(myId, false);
      // 停发音频：所有连接撤下音轨
      for (const p of peers.values()) { try { await p.sender.replaceTrack(null); } catch {} }
      if (localTrack) localTrack.enabled = false;
      sendState(); renderBar();
      return;
    }
    try {
      await ensureMicStream();
      micTested = true;
      localTrack.enabled = true;
      micOn = true;
      for (const p of peers.values()) { try { await p.sender.replaceTrack(localTrack); } catch {} }
      sendState(); renderBar();
      toastFn && toastFn('麦克风已开，可以说话了');
    } catch (e) {
      micOn = false; speaking = false; sendState(); renderBar();
      const msg = micErrorMessage(e);
      toastFn && toastFn(msg);
      const status = $('voice-status'); if (status) status.textContent = msg;
    }
  }
  function toggleListen() {
    ensureCtx();
    listening = !listening;
    for (const p of peers.values()) {
      if (p.audio) { p.audio.muted = !listening; if (listening) p.audio.play().catch(() => {}); }
    }
    sendState(); renderBar();
  }
  function watchLevel(stream, cb) {
    const ctx = ensureCtx(); if (!ctx) return;
    try {
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser(); analyser.fftSize = 512;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      const loop = () => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
        cb(Math.sqrt(sum / buf.length));
        requestAnimationFrame(loop);
      };
      loop();
    } catch {}
  }

  /* ---------- WebRTC mesh（perfect negotiation） ---------- */
  function createPeer(remoteId) {
    const polite = String(myId) < String(remoteId);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const transceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
    const peer = { pc, sender: transceiver.sender, audio: null, makingOffer: false, ignoreOffer: false, polite, speaking: false };
    if (micOn && localTrack) peer.sender.replaceTrack(localTrack).catch(() => {});
    pc.onicecandidate = ev => {
      if (ev.candidate && sendFn) sendFn({ type: 'voice-signal', to: remoteId, kind: 'ice', data: ev.candidate.toJSON() });
    };
    pc.ontrack = ev => {
      const stream = ev.streams[0] || new MediaStream([ev.track]);
      if (!peer.audio) {
        peer.audio = document.createElement('audio');
        peer.audio.autoplay = true; peer.audio.playsInline = true;
        peer.audio.style.display = 'none';
        document.body.appendChild(peer.audio);
      }
      peer.audio.srcObject = stream;
      peer.audio.muted = !listening;
      peer.audio.play().catch(() => {});
      watchLevel(stream, level => {
        const on = level > 0.035;
        if (on !== peer.speaking) { peer.speaking = on; setSpeaking(remoteId, on); }
      });
    };
    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        if (sendFn) sendFn({ type: 'voice-signal', to: remoteId, kind: 'offer', data: pc.localDescription.toJSON() });
      } catch {} finally { peer.makingOffer = false; }
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) {
        // 连接失败多半是 NAT 无 TURN；保留状态提示，不刷屏
        const status = $('voice-status');
        if (status && pc.connectionState === 'failed') {
          status.textContent = '有玩家的语音连不上（网络限制），可换网络或用文字聊天。';
        }
      }
    };
    peers.set(remoteId, peer);
    return peer;
  }
  function closePeer(remoteId) {
    const peer = peers.get(remoteId);
    if (!peer) return;
    try { peer.pc.close(); } catch {}
    if (peer.audio) { peer.audio.srcObject = null; peer.audio.remove(); }
    peers.delete(remoteId);
    setSpeaking(remoteId, false);
  }
  async function handleSignal(msg) {
    if (!joined || spectator || !myId) return;
    const remoteId = msg.from;
    let peer = peers.get(remoteId) || createPeer(remoteId);
    const pc = peer.pc;
    try {
      if (msg.kind === 'offer' || msg.kind === 'answer') {
        const desc = msg.data;
        const offerCollision = desc.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
        peer.ignoreOffer = !peer.polite && offerCollision;
        if (peer.ignoreOffer) return;
        await pc.setRemoteDescription(desc);
        if (desc.type === 'offer') {
          await pc.setLocalDescription();
          if (sendFn) sendFn({ type: 'voice-signal', to: remoteId, kind: 'answer', data: pc.localDescription.toJSON() });
        }
      } else if (msg.kind === 'ice') {
        try { await pc.addIceCandidate(msg.data); } catch (e) { if (!peer.ignoreOffer) throw e; }
      }
    } catch {}
  }
  function handlePeers(list) {
    peerInfo = new Map((list || []).map(p => [p.playerId, p]));
    if (!joined || spectator || !myId) { renderBar(); return; }
    const ids = new Set((list || []).map(p => p.playerId).filter(id => id !== myId));
    for (const id of ids) if (!peers.has(id)) createPeer(id);
    for (const id of [...peers.keys()]) if (!ids.has(id)) closePeer(id);
    // 说话状态以 presence 为准兜底（本地分析优先时也一致）
    for (const p of list || []) if (p.playerId !== myId && p.speaking) setSpeaking(p.playerId, true);
    renderBar();
  }

  return {
    init(send, toast) {
      sendFn = send; toastFn = toast;
      const talk = $('btn-talk'), listen = $('btn-listen');
      if (talk) talk.onclick = toggleMic;
      if (listen) listen.onclick = toggleListen;
      renderBar();
    },
    onJoined(playerId, isSpectator) {
      myId = playerId || null; spectator = !!isSpectator; joined = true;
      // 重连后重建连接，保留听筒偏好，麦克风默认关防回声
      for (const id of [...peers.keys()]) closePeer(id);
      micOn = false; speaking = false; speakingIds.clear();
      if (localTrack) localTrack.enabled = false;
      sendState(); renderBar();
    },
    onLeft() {
      joined = false; myId = null; spectator = false; micOn = false; speaking = false;
      for (const id of [...peers.keys()]) closePeer(id);
      if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; localTrack = null; }
      speakingIds.clear(); renderBar();
    },
    handleMessage(msg) {
      if (msg.type === 'voice-peers') handlePeers(msg.peers);
      else if (msg.type === 'voice-signal') handleSignal(msg);
      else if (msg.type === 'voice-peer-left') { closePeer(msg.playerId); peerInfo.delete(msg.playerId); renderBar(); }
    },
    get speakingIds() { return speakingIds; },
    get peerInfo() { return peerInfo; },
    refresh: renderBar,
  };
})();
window.AvalonVoice = AvalonVoice;
