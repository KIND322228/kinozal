'use strict';
let mic = null, voiceOn = false, voiceVersion = 0, requesting = false;
let relayMode = false, relayAudio = null, available = 0, voiceError = '', micError = '';
let micSample, micSignal, monitor, lastVoiceStatus = '', monitorBusy = false;
const peers = new Map(), relayPeers = new Map();
const iceList = () => cfg.ice || [{ urls: 'stun:stun.l.google.com:19302' }];
function vmsg(text) {
  lastVoiceStatus = '';
  $('vstat').hidden = !text;
  $('voiceInfo').textContent = text;
  $('voiceActions').replaceChildren();
}
function voiceButton(label, fn) {
  const b = document.createElement('button');
  b.className = 'sec sm';
  b.textContent = label;
  b.onclick = fn;
  $('voiceActions').append(b);
}
function voiceStatus() {
  if (!voiceOn) return;
  const t = mic?.getAudioTracks()[0];
  const retryMic = !t || t.readyState === 'ended' || (t.muted && t.enabled);
  const localSound = performance.now() - micSignal < 3000;
  const measured = performance.now() - micSample < 3000;
  const local = !t ? 'Вы только слушаете. ' + micError
    : t.readyState === 'ended' ? 'Микрофон отключён.'
    : !t.enabled ? 'Микрофон выключен.' : t.muted ? 'Микрофон временно недоступен.'
    : measured ? (localSound ? 'Микрофон улавливает звук.' : 'Ваш микрофон · тишина.') : '';
  const list = [...peers.values()];
  const blocked = relayMode ? relayAudio && relayAudio.ctx.state !== 'running' : list.some(o => o.blocked);
  const now = performance.now();
  const incoming = relayMode ? [...relayPeers.values()] : list;
  const receiving = incoming.some(o => now - o.received < 3500);
  const sound = incoming.some(o => now - o.sound < 3500);
  const failed = list.some(o => ['failed','disconnected'].includes(o.pc.iceConnectionState) ||
    (now - (o.received || o.created) > 12000 && !o.noStats));
  let status = 'Ждём собеседника…';
  if (!joined || !sock.connected) status = 'Ждём восстановления сети…';
  else if (voiceError) status = voiceError;
  else if (!prefs.voice) status = 'Громкость голосов на нуле.';
  else if (blocked) status = 'Воспроизведение остановлено.';
  else if (failed) status = 'Связь прервалась. Попробуйте через сервер.';
  else if (relayMode && !incoming.length) status = 'Попросите собеседника тоже выбрать «Через сервер».';
  else if (!relayMode && available && !list.length) status = 'Собеседник выбрал «Через сервер».';
  else if (receiving && (relayMode || list.some(o => o.playing))) status = sound ? 'Получен звук собеседника' : 'Поток идёт, на входе тишина';
  else if (list.some(o => o.noStats && o.playing)) status = 'Плеер запущен, уровень звука неизвестен';
  else if (incoming.length) status = 'Ждём аудиопоток…';
  const text = [relayMode ? 'Через сервер ·' : '', local, status].filter(Boolean).join(' ');
  const key = [text,!!blocked,retryMic,failed,!!voiceError,!!prefs.voice].join('|');
  if (key === lastVoiceStatus) return;
  vmsg(text);
  lastVoiceStatus = key;
  if (blocked || !prefs.voice) voiceButton('Включить звук', () => {
    if (!prefs.voice) {
      prefs.voice = 1;
      store25('preferences',prefs);
      $('voice25').value = '1';
      peers.forEach(setVoiceVolume);
      if (relayAudio) relayAudio.gain.gain.value = 1;
    }
    resumeVoice();
    voiceStatus();
  });
  if (retryMic) voiceButton('Повторить доступ', restartMic);
  if (failed || voiceError) voiceButton('Переподключить', reconnectVoice);
  if (relayMode) voiceButton('Напрямую', () => { relayMode = false; reconnectVoice(); });
  else voiceButton('Через сервер', () => $('relayDialog').showModal());
}
async function checkVoice() {
  voiceStatus();
  if (monitorBusy || relayMode || !voiceOn || document.hidden) return;
  monitorBusy = true;
  try {
    await Promise.all([...peers.values()].map(async o => {
      try {
        const stats = await o.pc.getStats();
        if (!voiceOn || relayMode || o.pc.signalingState === 'closed') return;
        stats.forEach(r => {
          if (r.type === 'media-source' && r.kind === 'audio' && Number.isFinite(r.totalAudioEnergy)) {
            micSample = performance.now();
            if (r.totalAudioEnergy > (o.sentEnergy || 0) + 1e-7) micSignal = micSample;
            o.sentEnergy = r.totalAudioEnergy;
          }
          if (r.type !== 'inbound-rtp' || (r.kind || r.mediaType) !== 'audio') return;
          if (r.packetsReceived > (o.packets || 0)) o.received = performance.now();
          if (r.totalAudioEnergy > (o.energy || 0) + 1e-7 || r.audioLevel > .001) o.sound = performance.now();
          o.energy = r.totalAudioEnergy;
          o.packets = r.packetsReceived;
        });
      } catch { o.noStats = true; }
    }));
  } finally { monitorBusy = false; voiceStatus(); }
}
function setVoiceVolume(o) {
  o.a.volume = prefs.voice;
  o.a.muted = prefs.voice === 0;
}
function playVoice(o) {
  if (!o.a.srcObject) return;
  o.a.play().catch(() => {
    if (!o.a.srcObject || !o.a.paused) return;
    o.blocked = true; o.playing = false; voiceStatus();
  });
}
function mkPeer(id) {
  let pc;
  try { pc = new RTCPeerConnection({ iceServers: iceList() }); }
  catch { pc = new RTCPeerConnection({ iceServers: [] }); }
  const a = document.createElement('audio'); a.autoplay = true; a.playsInline = true; document.body.appendChild(a);
  const o = { pc, a, q: [], created: performance.now(), pending: [] }; peers.set(id, o);
  if (mic) mic.getTracks().forEach((t) => pc.addTrack(t, mic));
  pc.onicecandidate = ({candidate}) => {
    if (!candidate || peers.get(id)!==o || !sock.connected) return;
    if (o.pending) o.pending.push(candidate);
    else sock.emit('vsig',{to:id,data:{c:candidate}});
  };
  a.onplaying = () => { o.playing = true; o.blocked = false; voiceStatus(); };
  a.onpause = () => {
    if (!a.srcObject) return;
    o.playing = false; o.blocked = true; voiceStatus();
  };
  pc.ontrack = ({track}) => {
    if (track.kind !== 'audio') return;
    o.track = track;
    track.onmute = track.onunmute = track.onended = voiceStatus;
    a.srcObject = new MediaStream([track]);
    setVoiceVolume(o);
    playVoice(o);
  };
  pc.oniceconnectionstatechange = voiceStatus;
  voiceStatus();
  return o;
}
function closePeer(id) {
  const o = peers.get(id); if (!o) return;
  o.pc.ontrack = o.pc.onicecandidate = o.pc.oniceconnectionstatechange = null;
  o.a.onpause = o.a.onplaying = null;
  peers.delete(id); o.a.srcObject = null; o.pc.close(); o.a.remove(); voiceStatus();
}
const flush = async (o) => { for (const c of o.q) await o.pc.addIceCandidate(c).catch(() => {}); o.q = []; };
function sendDescription(id,o) {
  if (peers.get(id)!==o || !sock.connected) return;
  sock.emit('vsig',{to:id,data:{d:o.pc.localDescription}});
  // Never send ICE candidates before the offer has created the remote peer.
  for(const c of o.pending) sock.emit('vsig',{to:id,data:{c}});
  o.pending = null;
}
async function callPeer(id) {
  if (peers.has(id)) return;
  const o = mkPeer(id);
  if (!mic) o.pc.addTransceiver('audio', { direction: 'recvonly' });
  await o.pc.setLocalDescription(await o.pc.createOffer());
  sendDescription(id,o);
}
async function receiveVoice({ from, data }) {
  if (!voiceOn || relayMode || !joined || !data) return;
  let o = peers.get(from);
  if (data.d) {
    if (data.d.type === 'offer') {
      if (o) closePeer(from);
      o = mkPeer(from);
      await o.pc.setRemoteDescription(data.d); await flush(o);
      await o.pc.setLocalDescription(await o.pc.createAnswer());
      sendDescription(from,o);
    } else if (o) { await o.pc.setRemoteDescription(data.d); await flush(o); }
  } else if (data.c && o) {
    if (o.pc.remoteDescription) o.pc.addIceCandidate(data.c).catch(() => {}); else o.q.push(data.c);
  }
}
sock.on('vsig', message => {
  const version = voiceVersion;
  receiveVoice(message).catch(() => {
    if (version === voiceVersion && voiceOn) { voiceError='Ошибка голосовой связи.'; voiceStatus(); }
  });
});
sock.on('vleft', closePeer);

function voiceUi() {
  $('micBtn').classList.toggle('on', voiceOn);
  $('micTxt').textContent = voiceOn ? 'Выйти' : 'Голос';
  const u = $('muteBtn');
  u.classList.toggle('hide', !voiceOn || !mic);
  const track = mic?.getAudioTracks()[0];
  const on = track?.readyState === 'live' && track.enabled && !track.muted;
  u.classList.toggle('off', !on);
  u.setAttribute('aria-label', on ? 'Микрофон включён' : 'Микрофон выключен');
  u.innerHTML = ''; u.appendChild(svgEl(on ? SV.mic : SV.micOff));
}
// Explicit opt-in only. Never persist frames or queue them for a reconnect.
function resetVoiceLinks() {
  [...peers.keys()].forEach(closePeer);
  available = 0;
  micSample = micSignal = undefined;
  relayPeers.clear();
  const audio = relayAudio;
  relayAudio = null;
  if (!audio) return;
  if (audio.capture) {
    audio.capture.port.onmessage = null;
    audio.capture.port.close();
    audio.capture.disconnect();
    audio.source.disconnect();
  }
  audio.ctx.onstatechange = null;
  audio.ctx.close().catch(()=>{});
}
function relayFailure(version, message) {
  if (version !== voiceVersion || !voiceOn) return;
  if (sock.connected) sock.emit('vleave');
  resetVoiceLinks();
  voiceError = message;
  voiceStatus();
}
async function startRelay(version) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const audio = relayAudio = {ctx, gain:ctx.createGain()};
    audio.gain.gain.value = prefs.voice;
    audio.gain.connect(ctx.destination);
    ctx.onstatechange = voiceStatus;
    ctx.resume().catch(voiceStatus);
    if (mic) {
      await ctx.audioWorklet.addModule('/voice-capture.js');
      if (version !== voiceVersion || audio !== relayAudio) return;
      audio.source = ctx.createMediaStreamSource(mic);
      audio.capture = new AudioWorkletNode(ctx,'kadr-voice',{numberOfOutputs:0,channelCount:1,channelCountMode:'explicit'});
      audio.capture.port.onmessage = ({data}) => {
        if (audio !== relayAudio || !joined || !sock.connected || !mic?.getAudioTracks()[0]?.enabled) return;
        micSample = performance.now();
        if (new Int16Array(data).some(s => s > 32 || s < -32)) micSignal = micSample;
        if (!relayPeers.size || !sock.io.engine?.transport?.writable) return;
        sock.volatile.emit('vpcm', btoa(String.fromCharCode(...new Uint8Array(data))));
      };
      audio.source.connect(audio.capture);
    }
    if (version !== voiceVersion || !sock.connected || !joined) return;
    voiceStatus();
    sock.timeout(7000).emit('vrelay',(err,ok)=>{
      if (err || !ok) relayFailure(version,err ? 'Сервер не ответил.' : 'Лимит в 4 участника.');
    });
  } catch {
    relayFailure(version,'Резервный режим недоступен. Попробуйте напрямую.');
  }
}
sock.on('vavailable', count => {
  if (voiceOn && !relayMode) { available = count; voiceStatus(); }
});
sock.on('vgroup', ids => {
  if (!relayAudio || !ids.includes(sock.id)) return;
  for (const id of relayPeers.keys()) if (!ids.includes(id)) relayPeers.delete(id);
  for (const id of ids) if (id !== sock.id && !relayPeers.has(id)) relayPeers.set(id,{next:0});
  voiceStatus();
});
sock.on('vpcm', (id, frame) => {
  const peer = relayPeers.get(id);
  if (!peer || !relayAudio || !voiceOn || !joined) return;
  const {ctx,gain} = relayAudio;
  if (ctx.state !== 'running') return;
  peer.received = performance.now();
  if (peer.next > ctx.currentTime + .28) return;
  const bytes = atob(frame);
  const buffer = ctx.createBuffer(1,640,16000);
  const channel = buffer.getChannelData(0);
  let peak = 0;
  for (let i=0;i<640;i++) {
    const raw = bytes.charCodeAt(2*i) | (bytes.charCodeAt(2*i+1) << 8);
    channel[i] = (raw >= 32768 ? raw-65536 : raw)/32768;
    peak = Math.max(peak,Math.abs(channel[i]));
  }
  if (peak > .001) peer.sound = peer.received;
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  node.connect(gain);
  if (peer.next < ctx.currentTime) peer.next = ctx.currentTime + .08;
  node.start(peer.next);
  peer.next += buffer.duration;
});
$('relayCancel').onclick = () => $('relayDialog').close();
$('relayAccept').onclick = () => {
  $('relayDialog').close();
  if (!voiceOn || !joined || !sock.connected) return;
  relayMode = true;
  reconnectVoice();
};

function reconnectVoice() {
  if (!voiceOn || !joined || !sock.connected) return;
  const version = ++voiceVersion;
  sock.emit('vleave');
  resetVoiceLinks();
  voiceError = '';
  voiceStatus();
  if (relayMode) return startRelay(version);
  if (!window.RTCPeerConnection) {
    voiceError = 'Прямая связь недоступна в этом окне.';
    return voiceStatus();
  }
  sock.timeout(7000).emit('vjoin', (err,ids) => {
    if (version !== voiceVersion || !voiceOn) return;
    if (err || !Array.isArray(ids)) { voiceError = 'Голосовой чат не ответил.'; return voiceStatus(); }
    voiceStatus();
    ids.forEach(id => callPeer(id).catch(() => {
      if (version === voiceVersion) { voiceError='Не удалось начать звонок.'; voiceStatus(); }
    }));
  });
}
function restartMic() {
  if (!joined || !sock.connected) return;
  const relay = relayMode;
  leaveVoice();
  relayMode = relay;
  joinVoice();
}
async function joinVoice() {
  if (requesting || !joined || !room || !sock.connected) return;
  micError = '';
  const version = ++voiceVersion;
  requesting = true;
  $('micTxt').textContent = 'Отмена';
  let req;
  try {
    vmsg('Запрашиваю микрофон…');
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('Unavailable','NotSupportedError');
    req = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('нет ответа 10 сек')), 10000);
    });
    const stream = await Promise.race([req, timeout]).finally(() => clearTimeout(timer));
    if (version !== voiceVersion) { stream.getTracks().forEach(t => t.stop()); return; }
    mic = stream;
    const track = mic.getAudioTracks()[0];
    if (track) track.onmute = track.onunmute = track.onended = () => {
      if (mic === stream) { voiceUi(); voiceStatus(); }
    };
  } catch (e) {
    if (req) req.then((s) => s.getTracks().forEach((t) => t.stop())).catch(() => {});
    if (version !== voiceVersion) return;
    mic = null;
    micError = ({
      NotAllowedError:'Разрешите Telegram доступ к микрофону в настройках телефона и в мини-приложении.',
      NotReadableError:'Микрофон занят. Завершите другой звонок.',
      NotFoundError:'Микрофон не найден.',
      NotSupportedError:'В этом окне микрофон недоступен. Обновите Telegram.'
    })[e.name] || 'Микрофон не ответил. Повторите запрос.';
  }
  requesting = false;
  voiceOn = true; voiceUi();
  monitor = setInterval(checkVoice,1200);
  voiceStatus();
  reconnectVoice();
}
function leaveVoice() {
  voiceVersion++; requesting = false;
  voiceOn = false; if (sock.connected) sock.emit('vleave');
  clearInterval(monitor);
  $('relayDialog').close();
  resetVoiceLinks();
  relayMode = false; voiceError = '';
  if (mic) mic.getTracks().forEach((t) => t.stop());
  mic = null; vmsg(''); voiceUi();
}
function addVoiceButtons() {
  const m = document.createElement('button'); m.id = 'micBtn'; m.className = 'tile';
  m.innerHTML='<svg class="i phIcon" aria-hidden="true"><use href="#iMic"/></svg>'; const mt = document.createElement('span'); mt.id = 'micTxt'; m.appendChild(mt);
  const u = document.createElement('button'); u.id = 'muteBtn'; u.className = 'hide';
  m.onclick = () => (voiceOn || requesting ? leaveVoice() : joinVoice());
  u.onclick = () => { const t = mic?.getAudioTracks()[0]; if (t?.readyState === 'ended') { return restartMic(); } if (t) { t.enabled = !t.enabled; voiceUi(); voiceStatus(); } };
  $('voiceSlot').appendChild(m); $('react').prepend(u); voiceUi();
}
addVoiceButtons();
function resumeVoice() {
  if (!voiceOn || document.hidden) return;
  if (relayAudio) relayAudio.ctx.resume().catch(voiceStatus);
  for (const o of peers.values()) if (o.a.paused || o.blocked) playVoice(o);
  voiceUi();
  checkVoice();
}
document.addEventListener('visibilitychange',resumeVoice);
window.addEventListener('pageshow',resumeVoice);
try { tg.onEvent?.('activated',resumeVoice); } catch {}
