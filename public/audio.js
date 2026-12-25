'use strict';
/* 全程程序生成音乐/音效（低沉雄浑）+ 预生成真人感中文女声旁白（低沉、沉稳、略慢）。
   旁白文件在 /audio/narration/*.mp3，同一女声；不使用浏览器机械朗读。 */
const AvalonAudio = (() => {
  let ctx = null, musicGain, sfxGain, voiceGain, master;
  let vols = { music: 0.45, sfx: 0.8, voice: 1.0, muted: false };
  try { Object.assign(vols, JSON.parse(localStorage.getItem('avalon-vols') || '{}')); } catch {}
  let mood = 'lobby', musicTimer = null, chordIdx = 0, voiceDuck = false;
  const narrationQueue = [];
  let narrationPlaying = false;

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.connect(ctx.destination);
    musicGain = ctx.createGain(); sfxGain = ctx.createGain(); voiceGain = ctx.createGain();
    musicGain.connect(master); sfxGain.connect(master); voiceGain.connect(master);
    applyVols();
    startMusic();
  }
  function applyVols() {
    if (!ctx) return;
    master.gain.value = vols.muted ? 0 : 1;
    musicGain.gain.value = vols.music * 0.5 * (voiceDuck ? 0.22 : 1); // 开麦/有人说话时压低音乐防回声盖话
    sfxGain.gain.value = vols.sfx;
    voiceGain.gain.value = vols.voice;
    localStorage.setItem('avalon-vols', JSON.stringify(vols));
  }
  function setVol(kind, v) { vols[kind] = v; applyVols(); }
  function toggleMute() { vols.muted = !vols.muted; applyVols(); return vols.muted; }

  /* 低沉弦乐垫：小调和弦进行，低八度锯齿波+低通，缓慢呼吸 */
  const MOODS = {
    lobby:    { chords: [[110, 164.8, 220], [98, 146.8, 196], [87.3, 130.8, 174.6], [98, 164.8, 196]], step: 4200, drum: 0 },
    night:    { chords: [[73.4, 110, 146.8], [69.3, 103.8, 138.6], [65.4, 98, 130.8], [69.3, 110, 146.8]], step: 5200, drum: 0 },
    discuss:  { chords: [[110, 130.8, 164.8], [98, 123.5, 146.8], [87.3, 110, 130.8], [98, 130.8, 164.8]], step: 3800, drum: 0.15 },
    quest:    { chords: [[73.4, 110, 146.8], [73.4, 116.5, 155.6], [82.4, 123.5, 164.8], [73.4, 110, 146.8]], step: 3000, drum: 0.5 },
    vote:     { chords: [[98, 146.8, 196], [92.5, 138.6, 185], [98, 146.8, 196], [110, 164.8, 220]], step: 3400, drum: 0.3 },
    lady:     { chords: [[130.8, 196, 261.6], [146.8, 220, 293.7], [164.8, 246.9, 329.6], [146.8, 220, 293.7]], step: 4600, drum: 0 },
    assassin: { chords: [[61.7, 92.5, 123.5], [58.3, 87.3, 116.5]], step: 2600, drum: 0.8 },
    ended:    { chords: [[130.8, 164.8, 196], [110, 146.8, 174.6], [98, 130.8, 164.8]], step: 4600, drum: 0 },
  };
  function pad(freqs, dur) {
    const t = ctx.currentTime;
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 520; filter.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + dur * 0.35);
    g.gain.linearRampToValueAtTime(0, t + dur);
    filter.connect(g); g.connect(musicGain);
    for (const f of freqs) {
      for (const det of [-4, 3]) {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det;
        o.connect(filter); o.start(t); o.stop(t + dur + 0.1);
      }
      const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = f / 2;
      const sg = ctx.createGain(); sg.gain.value = 0.5;
      sub.connect(sg); sg.connect(filter); sub.start(t); sub.stop(t + dur + 0.1);
    }
  }
  function drum(vol = 0.5, freq = 58) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(freq * 1.6, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
    o.connect(g); g.connect(sfxGain); o.start(t); o.stop(t + 0.6);
  }
  function startMusic() {
    if (musicTimer) return;
    const tick = () => {
      if (!ctx) return;
      const m = MOODS[mood] || MOODS.lobby;
      pad(m.chords[chordIdx % m.chords.length], m.step / 1000 + 0.8);
      if (m.drum > 0) { drum(m.drum * 0.5); setTimeout(() => drum(m.drum * 0.35, 52), m.step / 2); }
      chordIdx++;
      musicTimer = setTimeout(tick, m.step);
    };
    tick();
  }
  function setMood(m) { if (MOODS[m]) mood = m; }

  function tone(freq, dur, type = 'sine', vol = 0.3, slideTo = null, delay = 0) {
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(sfxGain); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, filterFreq, vol = 0.3, type = 'lowpass', delay = 0) {
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = filterFreq;
    const g = ctx.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(sfxGain); src.start(t);
  }
  const SFX = {
    click: () => tone(220, 0.08, 'triangle', 0.15),
    flip: () => noise(0.18, 1800, 0.18, 'bandpass'),
    horn: () => { tone(146.8, 0.9, 'sawtooth', 0.12); tone(220, 0.9, 'sawtooth', 0.08); drum(0.4); },
    votePass: () => { tone(196, 0.5, 'triangle', 0.25); tone(293.7, 0.7, 'triangle', 0.25, null, 0.15); drum(0.35); },
    voteFail: () => { tone(110, 0.8, 'sawtooth', 0.14, 82.4); drum(0.5, 50); },
    questSuccess: () => { [196, 246.9, 293.7, 392].forEach((f, i) => tone(f, 0.8, 'triangle', 0.22, null, i * 0.16)); drum(0.4); },
    questFail: () => { noise(1.4, 220, 0.5); tone(73.4, 1.4, 'sawtooth', 0.16, 55); drum(0.7, 44); },
    heartbeat: () => { drum(0.8, 52); setTimeout(() => drum(0.6, 48), 320); },
    dagger: () => { noise(0.35, 3200, 0.25, 'highpass'); tone(880, 0.3, 'sine', 0.1, 220, 0.05); },
    lady: () => { [659.3, 784, 987.8, 1318.5].forEach((f, i) => tone(f, 1.1, 'sine', 0.11, null, i * 0.22)); noise(1.2, 3200, 0.025, 'highpass'); },
    night: () => { tone(196, 1.6, 'sine', 0.1, 146.8); tone(293.7, 1.4, 'sine', 0.06, null, 0.35); },
    discuss: () => { tone(220, 0.5, 'triangle', 0.07); tone(261.6, 0.5, 'triangle', 0.07, null, 0.18); },
    vote: () => { drum(0.35, 66); tone(392, 0.45, 'triangle', 0.09, null, 0.12); },
    switch: () => { [392, 311.1, 466.2, 349.2].forEach((f, i) => tone(f, 0.8, 'triangle', 0.12, null, i * 0.16)); drum(0.4, 52); },
    noSwitch: () => { tone(329.6, 0.9, 'sine', 0.1); tone(329.6, 0.9, 'sine', 0.08, null, 0.3); },
    tick: () => tone(660, 0.06, 'square', 0.06),
    win: () => { [130.8, 164.8, 196, 261.6].forEach((f, i) => tone(f, 1.4, 'triangle', 0.24, null, i * 0.22)); drum(0.5); },
    lose: () => { [110, 103.8, 98, 87.3].forEach((f, i) => tone(f, 1.4, 'sawtooth', 0.12, null, i * 0.3)); noise(1.8, 180, 0.35); },
    join: () => tone(330, 0.25, 'triangle', 0.15),
    chat: () => tone(440, 0.1, 'sine', 0.07),
  };
  function sfx(name) { ensure(); if (SFX[name]) SFX[name](); }

  /* 旁白：预生成 mp3，同一低沉女声；排队播放不重叠 */
  function narrate(name) {
    narrationQueue.push(name);
    if (!narrationPlaying) playNextNarration();
  }
  function playNextNarration() {
    const name = narrationQueue.shift();
    if (!name) { narrationPlaying = false; return; }
    narrationPlaying = true;
    const src = (window.AVALON_NARRATION || {})[name] || `/audio/narration/${name}.mp3`;
    const audio = new Audio(src);
    audio.volume = vols.muted ? 0 : Math.min(1, vols.voice) * (voiceDuck ? 0.55 : 1);
    audio.onended = audio.onerror = () => playNextNarration();
    audio.play().catch(() => playNextNarration());
  }
  function setVoiceChatDuck(on) { if (voiceDuck !== !!on) { voiceDuck = !!on; applyVols(); } }
  return { ensure, setVol, toggleMute, setMood, sfx, narrate, setVoiceChatDuck, get vols() { return vols; } };
})();
