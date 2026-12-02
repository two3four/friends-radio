// FRIENDS RADIO - WhatsApp status video maker.
// Draws an animated vertical (9:16) dedication card on a canvas, adds the live radio sound
// (and optionally the selfie camera), records it with MediaRecorder and offers Share / Download.
const W = 720, H = 1280, FPS = 30;
const $ = (s) => document.querySelector(s);
const FONT = 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

let ded = null, opts = null, ctx = null, raf = 0;
let lenSec = 15, recording = false, recStart = 0, stopT = null;
let recorder = null, chunks = [], resultUrl = '', resultFile = null;
let actx = null, audioEl = null, audioNodes = [], analyser = null, freq = null;
let camStream = null, camVideo = null;
let hearts = [], lastHeart = 0;
const bokeh = Array.from({ length: 16 }, (_, i) => ({
  x: Math.random() * W, y: Math.random() * H, r: 30 + Math.random() * 110, s: 8 + Math.random() * 22, a: .05 + Math.random() * .08, p: i,
}));

/* ------------------------------------------------------------------ open / close */
export function openStatusVideo(d, o) {
  ded = d; opts = o;
  ctx = $('#svCanvas').getContext('2d');
  resetResult();
  const hasStream = !!o.streamUrl();
  $('#svSound').disabled = !hasStream;
  $('#svSound').checked = hasStream;
  $('#svCam').checked = false;
  $('#svOpts').hidden = false;
  $('#svRecord').hidden = false;
  $('#svRecord').disabled = false;
  $('#svRecord').textContent = '⏺ Record my status';
  $('#svHint').textContent = typeof MediaRecorder === 'undefined'
    ? 'Your browser cannot record videos. Try Chrome on Android or Safari on iPhone.'
    : 'Keep this screen open while it records. Then share it to WhatsApp → My status.';
  if (typeof MediaRecorder === 'undefined') $('#svRecord').disabled = true;
  $('#svModal').hidden = false;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(loop);
}

function cleanup() {
  cancelAnimationFrame(raf); raf = 0;
  clearTimeout(stopT);
  if (recorder && recorder.state !== 'inactive') { recorder.onstop = null; recorder.stop(); }
  recording = false;
  stopAudio();
  stopCam();
  resetResult();
}
// the modal closes through shared code (✕ / backdrop): clean up whenever it gets hidden
new MutationObserver(() => { if ($('#svModal').hidden) cleanup(); })
  .observe(document.getElementById('svModal'), { attributes: true, attributeFilter: ['hidden'] });

function resetResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = ''; resultFile = null;
  const v = $('#svResult'); v.pause(); v.removeAttribute('src'); v.hidden = true;
  $('#svCanvas').hidden = false;
  $('#svDone').hidden = true;
  $('#svProgress').hidden = true;
  $('#svBar').style.width = '0';
}

/* ------------------------------------------------------------------ options */
document.querySelectorAll('#svLen button').forEach((b) => b.addEventListener('click', () => {
  if (recording) return;
  lenSec = +b.dataset.len;
  document.querySelectorAll('#svLen button').forEach((x) => x.classList.toggle('on', x === b));
}));

$('#svCam').addEventListener('change', async (e) => {
  if (!e.target.checked) { stopCam(); return; }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 } }, audio: false });
    camVideo = document.createElement('video');
    camVideo.muted = true; camVideo.playsInline = true; camVideo.srcObject = camStream;
    await camVideo.play();
  } catch {
    e.target.checked = false; stopCam();
    opts.toast('📷 Camera not available (allow camera access to add your selfie)');
  }
});
function stopCam() {
  if (camStream) camStream.getTracks().forEach((t) => t.stop());
  camStream = null; camVideo = null;
}

/* ------------------------------------------------------------------ radio sound */
async function startAudio() {
  const url = opts.streamUrl();
  if (!url) return null;
  actx = actx || new (window.AudioContext || window.webkitAudioContext)();
  await actx.resume();
  audioEl = new Audio();
  audioEl.crossOrigin = 'anonymous';               // the stream sends CORS headers, so we may record it
  audioEl.src = url + (url.includes('?') ? '&' : '?') + 'rec=' + Date.now();
  const src = actx.createMediaElementSource(audioEl);
  analyser = actx.createAnalyser(); analyser.fftSize = 64; analyser.smoothingTimeConstant = .75;
  freq = new Uint8Array(analyser.frequencyBinCount);
  const dest = actx.createMediaStreamDestination();
  src.connect(analyser); analyser.connect(dest);  // not to the speakers: the main player already plays it
  audioNodes = [src, analyser, dest];
  await Promise.race([audioEl.play(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10000))]);
  return dest.stream.getAudioTracks()[0] || null;
}
function stopAudio() {
  if (audioEl) { audioEl.pause(); audioEl.removeAttribute('src'); audioEl.load(); }
  audioNodes.forEach((n) => { try { n.disconnect(); } catch {} });
  audioEl = null; audioNodes = []; analyser = null; freq = null;
}

/* ------------------------------------------------------------------ record */
function pickMime(withAudio) {
  const list = withAudio
    ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return list.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

$('#svRecord').addEventListener('click', async () => {
  if (recording) return;
  resetResult();
  $('#svRecord').disabled = true;
  let audioTrack = null;
  if ($('#svSound').checked) {
    $('#svRecord').textContent = '🎵 Tuning in…';
    try { audioTrack = await startAudio(); }
    catch { stopAudio(); opts.toast('🎵 Could not get the radio sound right now — recording without it'); }
  }
  const stream = $('#svCanvas').captureStream(FPS);
  if (audioTrack) stream.addTrack(audioTrack);
  const mimeType = pickMime(!!audioTrack);
  try {
    recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 3500000, audioBitsPerSecond: 128000 });
  } catch (err) {
    stopAudio();
    $('#svRecord').disabled = false; $('#svRecord').textContent = '⏺ Record my status';
    opts.toast('This browser cannot record video: ' + err.message);
    return;
  }
  chunks = [];
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  recorder.onstop = finish;
  recorder.start(500);
  recording = true; recStart = performance.now();
  $('#svOpts').hidden = true;
  $('#svProgress').hidden = false;
  $('#svRecord').textContent = '⏹ Recording… tap to stop';
  $('#svRecord').disabled = false;
  $('#svHint').textContent = 'Recording — keep this screen open 🎬';
  stopT = setTimeout(stopRecording, lenSec * 1000);
});
function stopRecording() {
  clearTimeout(stopT);
  if (recorder && recorder.state !== 'inactive') recorder.stop();
}
// while recording, the main button stops early
$('#svRecord').addEventListener('click', () => { if (recording && performance.now() - recStart > 1500) stopRecording(); }, true);

function finish() {
  recording = false;
  stopAudio();
  const type = (recorder.mimeType || 'video/webm').split(';')[0];
  const ext = type.includes('mp4') ? 'mp4' : 'webm';
  const blob = new Blob(chunks, { type });
  const slug = `${ded.from}-to-${ded.to}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'dedication';
  resultFile = new File([blob], `friends-radio-${slug}.${ext}`, { type });
  resultUrl = URL.createObjectURL(blob);
  const v = $('#svResult');
  v.src = resultUrl; v.hidden = false; $('#svCanvas').hidden = true;
  v.play().catch(() => {});
  $('#svDownload').href = resultUrl;
  $('#svDownload').download = resultFile.name;
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [resultFile] }));
  $('#svShare').hidden = !canShare;
  $('#svRecord').hidden = true;
  $('#svProgress').hidden = true;
  $('#svDone').hidden = false;
  $('#svHint').textContent = (canShare
    ? 'Tap “Share to WhatsApp”, pick WhatsApp, then “My status”.'
    : 'Download it, then open WhatsApp → Status → ➕ and pick this video.')
    + (ext === 'webm' ? ' (This browser saved a .webm file — if WhatsApp refuses it, record again in Chrome on Android or Safari on iPhone.)' : '');
}

$('#svShare').addEventListener('click', async () => {
  if (!resultFile) return;
  try {
    await navigator.share({ files: [resultFile], title: 'Song dedication 💌', text: `🎵 ${ded.song} — from ${ded.from} to ${ded.to} on ${opts.stationName}` });
  } catch (e) { if (e && e.name !== 'AbortError') opts.toast('Could not open sharing — use Download instead'); }
});
$('#svAgain').addEventListener('click', () => {
  resetResult();
  $('#svOpts').hidden = false; $('#svRecord').hidden = false;
  $('#svRecord').textContent = '⏺ Record my status';
  raf = raf || requestAnimationFrame(loop);
});

/* ------------------------------------------------------------------ drawing */
function loop(now) {
  draw(now / 1000);
  if (recording) {
    const p = Math.min(1, (performance.now() - recStart) / (lenSec * 1000));
    $('#svBar').style.width = (p * 100) + '%';
  }
  raf = requestAnimationFrame(loop);
}

function font(size, weight = 900, style = '') { ctx.font = `${style} ${weight} ${size}px ${FONT}`.trim(); }
function fit(text, maxW, maxSize, minSize, weight = 900) {
  let s = maxSize;
  for (; s > minSize; s -= 2) { font(s, weight); if (ctx.measureText(text).width <= maxW) return text; }
  font(minSize, weight);
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t === text ? t : t + '…';
}
function wrap(text, maxW, maxLines) {
  const words = text.split(/\s+/); const lines = []; let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = last + '…';
  }
  return lines;
}
function rrect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function center(text, y) { ctx.textAlign = 'center'; ctx.fillText(text, W / 2, y); }

function draw(t) {
  // animated background
  const shift = (Math.sin(t * .35) + 1) / 2;
  const g = ctx.createLinearGradient(0, 0, W * (.6 + shift * .4), H);
  g.addColorStop(0, '#ff4fa3');
  g.addColorStop(.5 + Math.sin(t * .5) * .12, '#8b5cf6');
  g.addColorStop(1, '#22d3ee');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const dark = ctx.createLinearGradient(0, 0, 0, H);
  dark.addColorStop(0, '#0b061a55'); dark.addColorStop(.45, '#0b061a22'); dark.addColorStop(1, '#0b061a88');
  ctx.fillStyle = dark; ctx.fillRect(0, 0, W, H);
  for (const b of bokeh) {
    const y = ((b.y - t * b.s) % (H + 300) + H + 300) % (H + 300) - 150;
    ctx.globalAlpha = b.a; ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(b.x + Math.sin(t * .6 + b.p) * 20, y, b.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.fillStyle = '#fff'; ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = '#0006'; ctx.shadowBlur = 18;

  // header
  font(40); center('📻 ' + (opts.stationName || 'Friends Radio').toUpperCase(), 118);
  ctx.shadowBlur = 0;
  font(22, 800);
  const live = ded.status === 'playing' ? '● ON AIR NOW' : '● LIVE RADIO';
  const lw = ctx.measureText(live).width + 36;
  ctx.fillStyle = '#ff3b5c'; rrect(W / 2 - lw / 2, 146, lw, 42, 21); ctx.fill();
  ctx.fillStyle = '#fff'; center(live, 175);

  // dedication card
  ctx.fillStyle = '#ffffff1f'; rrect(48, 236, W - 96, 560, 36); ctx.fill();
  ctx.strokeStyle = '#ffffff40'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#ffe4f3'; font(26, 900); center('💌  SONG DEDICATION', 296);

  ctx.shadowColor = '#0007'; ctx.shadowBlur = 20; ctx.fillStyle = '#fff';
  font(30, 700); ctx.globalAlpha = .85; center('from', 356); ctx.globalAlpha = 1;
  const fromTxt = fit(`${ded.avatar || '💌'} ${ded.from}`, W - 150, 92, 46);
  center(fromTxt, 448);
  const pulse = 1 + Math.sin(t * 4) * .08;
  font(Math.round(44 * pulse), 900); center('💖', 530);
  font(30, 700); ctx.globalAlpha = .85; center('dedicates to', 596); ctx.globalAlpha = 1;
  const toTxt = fit(ded.to, W - 150, 92, 46);
  center(toTxt, 690);
  ctx.shadowBlur = 0;

  // song
  ctx.fillStyle = '#00000038'; rrect(70, 830, W - 140, 150, 28); ctx.fill();
  ctx.fillStyle = '#fff';
  const songTxt = fit(`🎵 ${ded.song}`, W - 190, 50, 30);
  center(songTxt, 896);
  if (ded.artist) { ctx.globalAlpha = .9; center(fit(ded.artist, W - 190, 32, 24, 700), 948); ctx.globalAlpha = 1; }

  // message
  let y = 1036;
  if (ded.message) {
    font(34, 600, 'italic');
    const lines = wrap(`“${ded.message}”`, W - 140, 3);
    lines.forEach((l, i) => center(l, y + i * 44));
    y += lines.length * 44;
  }

  // selfie bubble + equalizer
  const eqY = 1176, hasCam = camVideo && camVideo.readyState >= 2;
  let eqX0 = 90, eqX1 = W - 90;
  if (hasCam) {
    const r = 84, cx = 130, cy = eqY - 40;
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
    const vw = camVideo.videoWidth, vh = camVideo.videoHeight, s = Math.min(vw, vh);
    ctx.translate(cx + r, cy - r); ctx.scale(-1, 1);              // mirror like a selfie
    ctx.drawImage(camVideo, (vw - s) / 2, (vh - s) / 2, s, s, 0, 0, r * 2, r * 2);
    ctx.restore();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    eqX0 = 240;
  }
  const bars = 22, gap = 8, bw = (eqX1 - eqX0 - gap * (bars - 1)) / bars;
  if (analyser) analyser.getByteFrequencyData(freq);
  for (let i = 0; i < bars; i++) {
    const v = analyser ? freq[Math.min(freq.length - 1, Math.floor(i * freq.length / bars * .8))] / 255
      : (Math.sin(t * 6 + i * .9) * .5 + .5) * (.35 + .65 * Math.abs(Math.sin(t * 1.7 + i * 2.3)));
    const h = 10 + v * 92;
    ctx.fillStyle = '#ffffffd9'; rrect(eqX0 + i * (bw + gap), eqY - h / 2 - 40, bw, h, bw / 2); ctx.fill();
  }

  // floating hearts
  if (t - lastHeart > .28) {
    lastHeart = t;
    hearts.push({ x: 60 + Math.random() * (W - 120), y: H + 40, vy: 140 + Math.random() * 120, s: 34 + Math.random() * 30, e: ['💖', '💕', '🎶', '✨', '💌'][Math.floor(Math.random() * 5)], ph: Math.random() * 6, t });
  }
  const dt = Math.min(.1, Math.max(0, t - (draw.last || t))); draw.last = t;
  hearts = hearts.filter((h) => h.y > -60).slice(-30);
  for (const h of hearts) {
    h.y -= h.vy * dt;
    ctx.globalAlpha = Math.max(0, Math.min(1, h.y / H * 1.6));
    font(h.s, 400); ctx.textAlign = 'center';
    ctx.fillText(h.e, h.x + Math.sin(t * 2 + h.ph) * 24, h.y);
  }
  ctx.globalAlpha = 1;

  // footer
  ctx.fillStyle = '#fff'; font(26, 800);
  center('🎧 Tune in: ' + location.host, H - 52);
  if (recording) {
    const p = Math.min(1, (performance.now() - recStart) / (lenSec * 1000));
    ctx.fillStyle = '#ffffff40'; ctx.fillRect(0, H - 10, W, 10);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, H - 10, W * p, 10);
  }
}
