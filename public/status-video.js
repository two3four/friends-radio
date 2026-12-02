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
  buildPicker();
  loadFonts().then(() => { if (!$('#svModal').hidden) renderThumbs(); });
  renderThumbs();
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
    ? 'Tap “Share to WhatsApp”, pick WhatsApp, then “My status”. The app link goes with it — if it is missing, just paste: it is copied for you.'
    : 'Download it, then open WhatsApp → Status → ➕ and pick this video. The app link is copied — paste it as the caption.')
    + (ext === 'webm' ? ' (This browser saved a .webm file — if WhatsApp refuses it, record again in Chrome on Android or Safari on iPhone.)' : '');
}

const appLink = () => location.origin + '/';
const caption = () => `💌 ${ded.from} dedicated "${ded.song}" to ${ded.to} on ${opts.stationName}! 🎧 Listen live and dedicate a song to your friends: ${appLink()}`;
function copyCaption() {
  try { navigator.clipboard.writeText(caption()).catch(() => {}); } catch {}
}
$('#svDownload').addEventListener('click', () => {
  copyCaption();
  opts.toast('🔗 App link copied — paste it as the caption on WhatsApp');
});
$('#svShare').addEventListener('click', async () => {
  if (!resultFile) return;
  try {
    copyCaption();     // some apps drop the text when sharing a video, so it is also on the clipboard to paste
    await navigator.share({ files: [resultFile], title: 'Song dedication 💌', text: caption() });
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

const fam = (f) => (f ? `${f}, ${FONT}` : FONT);
function font(size, weight = 900, style = '', family = FONT) { ctx.font = `${style} ${weight} ${size}px ${family}`.trim(); }
function fit(text, maxW, maxSize, minSize, weight = 900, style = '', family = FONT) {
  let s = maxSize;
  for (; s > minSize; s -= 2) { font(s, weight, style, family); if (ctx.measureText(text).width <= maxW) return text; }
  font(minSize, weight, style, family);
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
function shadow(s) { ctx.shadowColor = s ? s[0] : 'transparent'; ctx.shadowBlur = s ? s[1] : 0; }
function lin(x0, y0, x1, y1, stops) { const g = ctx.createLinearGradient(x0, y0, x1, y1); stops.forEach(([o, c]) => g.addColorStop(o, c)); return g; }
function rad(x, y, r0, r1, stops) { const g = ctx.createRadialGradient(x, y, r0, x, y, r1); stops.forEach(([o, c]) => g.addColorStop(o, c)); return g; }
function star4(x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, rr = i % 2 ? r * .28 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill();
}
const seeded = (n, f) => Array.from({ length: n }, (_, i) => f(i, Math.sin(i * 12.9898) * 43758.5453 % 1));

/* ------------------------------------------------------------------ templates */
const BEBAS = fam('"Bebas Neue"'), PLAYFAIR = fam('"Playfair Display"'), PACIFICO = fam('Pacifico');
const skyStars = seeded(70, (i) => ({ x: Math.random() * W, y: Math.random() * 760, r: .8 + Math.random() * 2.2, p: Math.random() * 6 }));
const birds = seeded(5, (i) => ({ y: 220 + Math.random() * 260, s: 30 + Math.random() * 40, o: Math.random() * W, k: .6 + Math.random() * .5 }));

const TEMPLATES = [
  {
    id: 'love', name: 'Pink Love',
    bg(t) {
      const shift = (Math.sin(t * .35) + 1) / 2;
      ctx.fillStyle = lin(0, 0, W * (.6 + shift * .4), H, [[0, '#ff4fa3'], [.5 + Math.sin(t * .5) * .12, '#8b5cf6'], [1, '#22d3ee']]);
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = lin(0, 0, 0, H, [[0, '#0b061a55'], [.45, '#0b061a22'], [1, '#0b061a88']]); ctx.fillRect(0, 0, W, H);
      for (const b of bokeh) {
        const y = ((b.y - t * b.s) % (H + 300) + H + 300) % (H + 300) - 150;
        ctx.globalAlpha = b.a; ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(b.x + Math.sin(t * .6 + b.p) * 20, y, b.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
    ink: '#fff', soft: '#ffe4f3', accent: '#ff4fa3', glow: ['#0007', 20], text: ['#0006', 14],
    card: ['#ffffff1f', '#ffffff40'], songBox: '#00000038', badge: ['#ff3b5c', '#fff'],
    head: { family: FONT, weight: 900, max: 92, min: 46 }, label: { family: FONT, weight: 700, size: 30 },
    eq: 'bars', eqColor: '#ffffffd9', icon: '💖',
    parts: { kind: 'rise', every: .28, items: ['💖', '💕', '🎶', '✨', '💌'] },
  },
  {
    id: 'neon', name: 'Neon Night',
    bg(t) {
      ctx.fillStyle = lin(0, 0, 0, H, [[0, '#05021a'], [.6, '#2a0845'], [1, '#12001f']]); ctx.fillRect(0, 0, W, H);
      for (const s of skyStars) { ctx.globalAlpha = .35 + .65 * Math.abs(Math.sin(t * 1.4 + s.p)); ctx.fillStyle = '#fff'; ctx.fillRect(s.x, s.y, s.r, s.r); }
      ctx.globalAlpha = 1;
      const hz = 1060, r = 250;
      ctx.fillStyle = rad(W / 2, hz - 120, 40, 460, [[0, '#ff2bd655'], [1, '#ff2bd600']]); ctx.fillRect(0, hz - 600, W, 600);
      ctx.save(); ctx.beginPath(); ctx.arc(W / 2, hz, r, Math.PI, 0); ctx.clip();
      ctx.fillStyle = lin(0, hz - r, 0, hz, [[0, '#ffd319'], [.55, '#ff2975'], [1, '#8c1eff']]); ctx.fillRect(W / 2 - r, hz - r, r * 2, r);
      ctx.fillStyle = '#2a0845';
      for (let i = 0; i < 8; i++) { const y = hz - 12 - i * 24 - ((t * 14) % 24), h = 11 - i * 1.4; if (h > 0) ctx.fillRect(W / 2 - r, y, r * 2, h); }
      ctx.restore();
      ctx.fillStyle = '#12001f'; ctx.fillRect(0, hz, W, H - hz);
      ctx.strokeStyle = '#ff2bd6'; ctx.lineWidth = 2; ctx.shadowColor = '#ff2bd6'; ctx.shadowBlur = 10;
      for (let i = -14; i <= 14; i++) { ctx.beginPath(); ctx.moveTo(W / 2 + i * 22, hz); ctx.lineTo(W / 2 + i * 150, H); ctx.stroke(); }
      const off = (t * .5) % 1;
      for (let k = 0; k < 9; k++) {
        const p = (k + off) / 9, y = hz + (H - hz) * p * p;
        ctx.globalAlpha = .25 + .75 * p; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }
      ctx.globalAlpha = 1; shadow(null);
    },
    ink: '#fff', soft: '#7df9ff', accent: '#ff2bd6', nameInk: '#ffffff', glow: ['#22d3ee', 34], text: ['#000a', 12],
    card: ['#ffffff08', '#22d3eeaa'], songBox: '#05021acc', badge: ['#ff2bd6', '#fff'],
    head: { family: BEBAS, weight: 400, max: 108, min: 56, upper: true }, label: { family: BEBAS, weight: 400, size: 38, upper: true },
    eq: 'wave', eqColor: '#22d3ee', icon: '⚡',
    parts: { kind: 'twinkle', every: .12, items: ['#22d3ee', '#ff2bd6', '#fff'], area: [0, 0, W, 1000] },
  },
  {
    id: 'sunset', name: 'Golden Hour',
    bg(t) {
      ctx.fillStyle = lin(0, 0, 0, H, [[0, '#2e1a47'], [.42, '#c8456b'], [.72, '#ff8c5a'], [1, '#ffd194']]); ctx.fillRect(0, 0, W, H);
      const sy = 1010 + Math.sin(t * .4) * 8;
      ctx.fillStyle = rad(W / 2, sy, 60, 520, [[0, '#fff4c2ee'], [.35, '#ffd27a66'], [1, '#ffd27a00']]); ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff3c4'; ctx.beginPath(); ctx.arc(W / 2, sy, 120, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#3a1c3a'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      for (const b of birds) {
        const x = ((b.o + t * b.s) % (W + 120)) - 60, f = Math.sin(t * 6 * b.k) * 8;
        ctx.beginPath(); ctx.moveTo(x - 16, b.y - f); ctx.quadraticCurveTo(x - 8, b.y - 6, x, b.y); ctx.quadraticCurveTo(x + 8, b.y - 6, x + 16, b.y - f); ctx.stroke();
      }
      ctx.fillStyle = '#5a2748';
      ctx.beginPath(); ctx.moveTo(0, 1120); ctx.quadraticCurveTo(200, 1040, 420, 1130); ctx.quadraticCurveTo(600, 1190, W, 1110); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();
      ctx.fillStyle = '#3a1c3a';
      ctx.beginPath(); ctx.moveTo(0, 1190); ctx.quadraticCurveTo(260, 1120, 480, 1200); ctx.quadraticCurveTo(620, 1240, W, 1180); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();
    },
    ink: '#fff', soft: '#ffe7c7', accent: '#ffb347', glow: ['#6a1f3dcc', 22], text: ['#4a1530aa', 14],
    card: ['#ffffff1a', '#ffe7c766'], songBox: '#3a1c3a55', badge: ['#ffb347', '#3a1c3a'],
    head: { family: PLAYFAIR, weight: 900, style: 'italic', max: 96, min: 48 }, label: { family: PACIFICO, weight: 400, size: 32 },
    eq: 'dots', eqColor: '#fff3c4', icon: '🌅',
    parts: { kind: 'twinkle', every: .16, items: ['#fff3c4', '#ffd27a'], area: [0, 0, W, 1100] },
  },
  {
    id: 'royal', name: 'Royal Gold',
    bg(t) {
      ctx.fillStyle = rad(W / 2, 520, 50, 1000, [[0, '#0f5a43'], [1, '#03170f']]); ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = '#f5c76b10'; ctx.lineWidth = 1.5;
      for (let i = -H; i < W + H; i += 60) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + H, H); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(i, H); ctx.lineTo(i + H, 0); ctx.stroke();
      }
      // crescent moon
      const r = 34, d = 18, th = Math.atan2(Math.sqrt(r * r - d * d / 4), d / 2);
      ctx.save(); ctx.translate(W - 112, 300 + Math.sin(t) * 4); ctx.rotate(-.5);
      ctx.fillStyle = '#f5c76b'; ctx.shadowColor = '#f5c76b'; ctx.shadowBlur = 24;
      ctx.beginPath(); ctx.arc(0, 0, r, th, -th); ctx.arc(d, 0, r, -(Math.PI - th), Math.PI - th, true); ctx.fill();
      ctx.restore();
    },
    fg(t) {
      ctx.strokeStyle = '#f5c76b'; ctx.lineWidth = 4; rrect(22, 22, W - 44, H - 44, 26); ctx.stroke();
      ctx.lineWidth = 1.5; rrect(36, 36, W - 72, H - 72, 18); ctx.stroke();
      ctx.fillStyle = '#f5c76b';
      for (const [x, y] of [[36, 36], [W - 36, 36], [36, H - 36], [W - 36, H - 36], [W / 2, 22], [W / 2, H - 22]]) {
        ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillRect(-9, -9, 18, 18); ctx.restore();
      }
      const a = .5 + .5 * Math.sin(t * 2);
      ctx.globalAlpha = .5 + a * .5; star4(W / 2, 22, 22); star4(W / 2, H - 22, 22); ctx.globalAlpha = 1;
    },
    ink: '#fff7e0', soft: '#f5c76b', accent: '#f5c76b', nameInk: '#f8d98f', glow: ['#000c', 18], text: ['#000a', 12],
    card: ['#00000026', '#f5c76b88'], songBox: '#00000040', badge: ['#f5c76b', '#062a1e'],
    head: { family: PLAYFAIR, weight: 900, style: 'italic', max: 96, min: 48 }, label: { family: PLAYFAIR, weight: 900, style: 'italic', size: 30 },
    eq: 'bars', eqColor: '#f5c76bdd', icon: '✨',
    parts: { kind: 'twinkle', every: .1, items: ['#f5c76b', '#fff2c6'], area: [40, 40, W - 80, H - 80] },
  },
  {
    id: 'vinyl', name: 'Retro Vinyl',
    bg(t) {
      ctx.fillStyle = '#f4e7cc'; ctx.fillRect(0, 0, W, H);
      ctx.save(); ctx.translate(W / 2, -160);
      for (let i = 0; i < 36; i++) {
        ctx.rotate(Math.PI * 2 / 36);
        if (i % 2) { ctx.fillStyle = '#ecd9b2'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-90, 2000); ctx.lineTo(90, 2000); ctx.fill(); }
      }
      ctx.restore();
      ctx.fillStyle = '#e4572e'; ctx.fillRect(0, 0, W, 14); ctx.fillStyle = '#f2a541'; ctx.fillRect(0, 14, W, 10); ctx.fillStyle = '#2b7a78'; ctx.fillRect(0, 24, W, 8);
      // spinning record peeking from the bottom
      const cx = W / 2, cy = H + 290, R = 420;
      ctx.fillStyle = '#141414'; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffffff12'; ctx.lineWidth = 1.5;
      for (let r = 160; r < R - 10; r += 9) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke(); }
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 1.6);
      ctx.fillStyle = '#ffffff16'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, -.25, .25); ctx.fill();
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, R, Math.PI - .25, Math.PI + .25); ctx.fill();
      ctx.fillStyle = '#e4572e'; ctx.beginPath(); ctx.arc(0, 0, 140, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f4e7cc'; font(26, 400, '', BEBAS); ctx.textAlign = 'center';
      for (let i = 0; i < 2; i++) { ctx.rotate(Math.PI); ctx.fillText('FRIENDS RADIO', 0, -100); }
      ctx.restore();
    },
    ink: '#2b1a12', soft: '#8a4b2a', accent: '#e4572e', glow: null, text: null, footInk: '#f4e7cc',
    card: ['#ffffff66', '#2b1a1233'], songBox: '#2b1a12', songInk: '#f4e7cc', badge: ['#e4572e', '#fff'],
    head: { family: BEBAS, weight: 400, max: 110, min: 56, upper: true }, label: { family: PACIFICO, weight: 400, size: 30 },
    eq: 'bars', eqColor: '#e4572e', icon: '📀',
    parts: { kind: 'rise', every: .5, items: ['🎵', '🎶', '🎷', '🎸'] },
  },
  {
    id: 'ocean', name: 'Ocean Blue',
    bg(t) {
      ctx.fillStyle = lin(0, 0, 0, H, [[0, '#4fd1ff'], [.45, '#1a73e8'], [1, '#04145a']]); ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 5; i++) {
        const x = 80 + i * 150 + Math.sin(t * .5 + i) * 40;
        ctx.fillStyle = lin(0, 0, 0, 1000, [[0, '#ffffff30'], [1, '#ffffff00']]);
        ctx.beginPath(); ctx.moveTo(x - 30, 0); ctx.lineTo(x + 30, 0); ctx.lineTo(x + 140, 1000); ctx.lineTo(x - 60, 1000); ctx.fill();
      }
      [['#ffffff22', 1130, 22, 1.2], ['#ffffff33', 1170, 18, -1.5], ['#ffffff55', 1215, 14, 2]].forEach(([c, y0, a, s]) => {
        ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(0, H);
        for (let x = 0; x <= W; x += 20) ctx.lineTo(x, y0 + Math.sin(x / 90 + t * s) * a);
        ctx.lineTo(W, H); ctx.fill();
      });
    },
    ink: '#fff', soft: '#d6f3ff', accent: '#4fd1ff', glow: ['#04145a99', 22], text: ['#04145a88', 12],
    card: ['#ffffff1c', '#ffffff55'], songBox: '#04145a55', badge: ['#fff', '#1a73e8'],
    head: { family: FONT, weight: 900, max: 92, min: 46 }, label: { family: PACIFICO, weight: 400, size: 30 },
    eq: 'wave', eqColor: '#ffffffdd', icon: '🌊',
    parts: { kind: 'bubble', every: .18 },
  },
  {
    id: 'clean', name: 'Clean White',
    bg(t) {
      ctx.fillStyle = '#fbf6f0'; ctx.fillRect(0, 0, W, H);
      [['#ffb3d1', 140, 260, 260, .7], ['#b3e5ff', 600, 520, 280, .9], ['#d8c8ff', 220, 980, 300, 1.1]].forEach(([c, x, y, r, s]) => {
        ctx.fillStyle = rad(x + Math.sin(t * .4 * s) * 60, y + Math.cos(t * .3 * s) * 50, 0, r, [[0, c + 'aa'], [1, c + '00']]);
        ctx.fillRect(0, 0, W, H);
      });
    },
    ink: '#141414', soft: '#6b6b6b', accent: '#ff4fa3', nameInk: '#111', glow: null, text: null,
    card: null, songBox: '#14141410', badge: ['#141414', '#fff'],
    head: { family: BEBAS, weight: 400, max: 114, min: 58, upper: true }, label: { family: FONT, weight: 600, size: 28 },
    eq: 'bars', eqColor: '#ff4fa3', icon: '🤍', camRing: '#141414',
    parts: { kind: 'fall', every: .09, items: ['#ff4fa3', '#22d3ee', '#ffd319', '#8b5cf6', '#34d399'] },
  },
  {
    id: 'filmy', name: 'Filmy Stage',
    bg(t) {
      const folds = [];
      for (let i = 0; i <= 14; i++) folds.push([i / 14, i % 2 ? '#8e0b1f' : '#4a0410']);
      ctx.fillStyle = lin(0, 0, W, 0, folds); ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = lin(0, 0, 0, H, [[0, '#00000099'], [.3, '#00000000'], [.8, '#00000033'], [1, '#000000cc']]); ctx.fillRect(0, 0, W, H);
      const sx = W / 2 + Math.sin(t * .7) * 90;
      ctx.fillStyle = rad(sx, 560, 20, 520, [[0, '#ffe9a855'], [1, '#ffe9a800']]); ctx.fillRect(0, 0, W, H);
    },
    fg(t) {
      const step = 46, on = Math.floor(t * 4);
      const pts = [];
      for (let x = 30; x <= W - 30; x += step) { pts.push([x, 30]); pts.push([x, H - 30]); }
      for (let y = 30 + step; y < H - 30; y += step) { pts.push([30, y]); pts.push([W - 30, y]); }
      pts.forEach(([x, y], i) => {
        const lit = (i + on) % 3 !== 0;
        ctx.fillStyle = lit ? '#ffe9a8' : '#7a5a1e';
        ctx.shadowColor = '#ffd27a'; ctx.shadowBlur = lit ? 16 : 0;
        ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
      });
      shadow(null);
    },
    ink: '#fff6dc', soft: '#ffd27a', accent: '#ffd27a', nameInk: '#ffe39a', glow: ['#000', 24], text: ['#000c', 12],
    card: ['#00000040', '#ffd27a88'], songBox: '#00000059', badge: ['#ffd27a', '#4a0410'],
    head: { family: BEBAS, weight: 400, max: 110, min: 56, upper: true }, label: { family: PACIFICO, weight: 400, size: 32 },
    eq: 'bars', eqColor: '#ffd27add', icon: '🎬',
    parts: { kind: 'rise', every: .35, items: ['⭐', '🌟', '✨', '🎞️'] },
  },
];
let tpl = TEMPLATES[0];
try { tpl = TEMPLATES.find((x) => x.id === localStorage.getItem('svTpl')) || tpl; } catch {}

/* ------------------------------------------------------------------ template picker */
let fontsReady = null;
function loadFonts() {
  if (fontsReady) return fontsReady;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = 'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Pacifico&family=Playfair+Display:ital,wght@1,900&display=swap';
  fontsReady = new Promise((res) => { l.onload = res; l.onerror = res; setTimeout(res, 4000); document.head.append(l); })
    .then(() => Promise.all(['40px "Bebas Neue"', '40px Pacifico', 'italic 900 40px "Playfair Display"']
      .map((f) => document.fonts.load(f).catch(() => {}))));
  return fontsReady;
}

function buildPicker() {
  const box = $('#svTpls');
  if (!box.children.length) {
    TEMPLATES.forEach((tp) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'sv-tpl'; b.dataset.id = tp.id; b.title = tp.name;
      const c = document.createElement('canvas'); c.width = 90; c.height = 160;
      const s = document.createElement('span'); s.textContent = tp.name;
      b.append(c, s);
      b.addEventListener('click', () => { if (!recording) chooseTemplate(tp); });
      box.append(b);
    });
  }
  markPicked();
}
function markPicked() {
  document.querySelectorAll('#svTpls .sv-tpl').forEach((b) => b.classList.toggle('on', b.dataset.id === tpl.id));
}
function chooseTemplate(tp) {
  tpl = tp; parts = []; markPicked();
  try { localStorage.setItem('svTpl', tp.id); } catch {}
}
function renderThumbs() {
  const big = document.createElement('canvas'); big.width = W; big.height = H;
  const main = ctx, keep = tpl;
  ctx = big.getContext('2d');
  document.querySelectorAll('#svTpls .sv-tpl').forEach((b) => {
    tpl = TEMPLATES.find((x) => x.id === b.dataset.id);
    draw(2.2, true);
    b.querySelector('canvas').getContext('2d').drawImage(big, 0, 0, 90, 160);
  });
  ctx = main; tpl = keep;
}

/* ------------------------------------------------------------------ frame */
let parts = [], lastSpawn = 0, lastT = 0;
function spawn(P, t) {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  if (P.kind === 'rise') return { k: 'rise', x: 60 + Math.random() * (W - 120), y: H + 40, vy: 140 + Math.random() * 120, s: 34 + Math.random() * 30, e: pick(P.items), ph: Math.random() * 6 };
  if (P.kind === 'fall') return { k: 'fall', x: Math.random() * W, y: -20, vy: 140 + Math.random() * 140, rot: Math.random() * 6, vr: (Math.random() - .5) * 8, c: pick(P.items), w: 10 + Math.random() * 10, h: 6 + Math.random() * 6, ph: Math.random() * 6 };
  if (P.kind === 'bubble') return { k: 'bubble', x: 40 + Math.random() * (W - 80), y: H + 20, vy: 80 + Math.random() * 90, r: 5 + Math.random() * 14, ph: Math.random() * 6 };
  const [ax, ay, aw, ah] = P.area || [0, 0, W, H];
  return { k: 'twinkle', x: ax + Math.random() * aw, y: ay + Math.random() * ah, c: pick(P.items), r: 8 + Math.random() * 16, born: t, life: 1.2 + Math.random() };
}
function particles(t, dt) {
  const P = tpl.parts;
  if (t - lastSpawn > P.every) { lastSpawn = t; parts.push(spawn(P, t)); }
  parts = parts.filter((p) => (p.k === 'twinkle' ? t - p.born < p.life : p.y > -60 && p.y < H + 80)).slice(-70);
  for (const p of parts) {
    if (p.k === 'rise') {
      p.y -= p.vy * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.y / H * 1.6));
      font(p.s, 400); ctx.textAlign = 'center';
      ctx.fillText(p.e, p.x + Math.sin(t * 2 + p.ph) * 24, p.y);
    } else if (p.k === 'fall') {
      p.y += p.vy * dt; p.rot += p.vr * dt;
      ctx.globalAlpha = 1; ctx.fillStyle = p.c;
      ctx.save(); ctx.translate(p.x + Math.sin(t * 2 + p.ph) * 20, p.y); ctx.rotate(p.rot); ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
    } else if (p.k === 'bubble') {
      p.y -= p.vy * dt;
      ctx.globalAlpha = .7; ctx.strokeStyle = '#ffffffcc'; ctx.lineWidth = 2;
      const x = p.x + Math.sin(t * 2 + p.ph) * 14;
      ctx.beginPath(); ctx.arc(x, p.y, p.r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#ffffff99'; ctx.beginPath(); ctx.arc(x - p.r * .35, p.y - p.r * .35, p.r * .22, 0, Math.PI * 2); ctx.fill();
    } else {
      const a = (t - p.born) / p.life;
      ctx.globalAlpha = Math.sin(a * Math.PI); ctx.fillStyle = p.c;
      star4(p.x, p.y, p.r * (.6 + .4 * Math.sin(a * Math.PI)));
    }
  }
  ctx.globalAlpha = 1;
}

function eqValue(i, bars, t) {
  return analyser ? freq[Math.min(freq.length - 1, Math.floor(i * freq.length / bars * .8))] / 255
    : (Math.sin(t * 6 + i * .9) * .5 + .5) * (.35 + .65 * Math.abs(Math.sin(t * 1.7 + i * 2.3)));
}
function equalizer(x0, x1, cy, t) {
  const bars = tpl.eq === 'dots' ? 16 : 22;
  if (analyser) analyser.getByteFrequencyData(freq);
  ctx.fillStyle = tpl.eqColor; ctx.strokeStyle = tpl.eqColor;
  if (tpl.eq === 'wave') {
    ctx.lineWidth = 5; ctx.lineCap = 'round';
    for (const sgn of [1, -1]) {
      ctx.beginPath();
      for (let i = 0; i <= bars; i++) {
        const x = x0 + (x1 - x0) * i / bars, v = eqValue(i, bars, t) * Math.sin(Math.PI * i / bars);
        const y = cy - sgn * v * 46;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.globalAlpha = sgn > 0 ? 1 : .45; ctx.stroke();
    }
    ctx.globalAlpha = 1;
    return;
  }
  const gap = 8, bw = (x1 - x0 - gap * (bars - 1)) / bars;
  for (let i = 0; i < bars; i++) {
    const v = eqValue(i, bars, t), x = x0 + i * (bw + gap);
    if (tpl.eq === 'dots') {
      const n = 1 + Math.round(v * 6);
      for (let k = 0; k < n; k++) { ctx.beginPath(); ctx.arc(x + bw / 2, cy + 40 - k * 15, Math.min(6, bw / 2), 0, Math.PI * 2); ctx.fill(); }
    } else {
      const h = 10 + v * 92;
      rrect(x, cy - h / 2, bw, h, bw / 2); ctx.fill();
    }
  }
}

function draw(t, thumb = false) {
  const tp = tpl;
  const dt = thumb ? 0 : Math.min(.1, Math.max(0, t - (lastT || t)));
  if (!thumb) lastT = t;
  ctx.save();
  tp.bg(t);
  ctx.restore();
  ctx.textBaseline = 'alphabetic';
  const up = (s, o) => (o && o.upper ? s.toUpperCase() : s);

  // header
  ctx.fillStyle = tp.ink; shadow(tp.text);
  const station = (opts && opts.stationName) || 'Friends Radio';
  font(42, tp.head.weight, tp.head.style || '', tp.head.family);
  center('📻 ' + station.toUpperCase(), 118);
  shadow(null);
  font(22, 800);
  const live = ded.status === 'playing' ? '● ON AIR NOW' : '● LIVE RADIO';
  const lw = ctx.measureText(live).width + 36;
  ctx.fillStyle = tp.badge[0]; rrect(W / 2 - lw / 2, 146, lw, 42, 21); ctx.fill();
  ctx.fillStyle = tp.badge[1]; center(live, 175);

  // names card
  if (tp.card) {
    ctx.fillStyle = tp.card[0]; rrect(48, 236, W - 96, 560, 36); ctx.fill();
    ctx.strokeStyle = tp.card[1]; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.fillStyle = tp.accent; font(26, 900); shadow(tp.text);
  center('💌  SONG DEDICATION', 296);

  const L = tp.label;
  ctx.fillStyle = tp.soft;
  font(L.size, L.weight, L.style || '', L.family); center(up('from', L), 348);
  font(L.size, L.weight, L.style || '', L.family); center(up('dedicates to', L), 588);

  const H_ = tp.head;
  ctx.fillStyle = tp.nameInk || tp.ink; shadow(tp.glow);
  const fromTxt = fit(up(`${ded.avatar || '💌'} ${ded.from}`, H_), W - 150, H_.max, H_.min, H_.weight, H_.style || '', H_.family);
  center(fromTxt, 452);
  const toTxt = fit(up(ded.to, H_), W - 150, H_.max, H_.min, H_.weight, H_.style || '', H_.family);
  center(toTxt, 706);
  shadow(null);
  const pulse = 1 + Math.sin(t * 4) * .08;
  font(Math.round(44 * pulse), 400); center(tp.icon, 532);

  // song
  ctx.fillStyle = tp.songBox; rrect(70, 830, W - 140, 150, 28); ctx.fill();
  ctx.fillStyle = tp.songInk || tp.ink; shadow(tp.songInk ? null : tp.text);
  center(fit(`🎵 ${ded.song}`, W - 190, 50, 30), 896);
  if (ded.artist) { ctx.globalAlpha = .9; center(fit(ded.artist, W - 190, 32, 24, 700), 948); ctx.globalAlpha = 1; }

  // message
  ctx.fillStyle = tp.ink; shadow(tp.text);
  if (ded.message) {
    font(34, 600, 'italic');
    wrap(`“${ded.message}”`, W - 140, 3).forEach((l, i) => center(l, 1036 + i * 44));
  }
  shadow(null);

  // selfie bubble + equalizer
  const eqY = 1136, hasCam = !thumb && camVideo && camVideo.readyState >= 2;
  let eqX0 = 90;
  if (hasCam) {
    const r = 84, cx = 130, cy = eqY;
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
    const vw = camVideo.videoWidth, vh = camVideo.videoHeight, s = Math.min(vw, vh);
    ctx.translate(cx + r, cy - r); ctx.scale(-1, 1);              // mirror like a selfie
    ctx.drawImage(camVideo, (vw - s) / 2, (vh - s) / 2, s, s, 0, 0, r * 2, r * 2);
    ctx.restore();
    ctx.strokeStyle = tp.camRing || '#fff'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    eqX0 = 240;
  }
  equalizer(eqX0, W - 90, eqY, t);

  if (!thumb) particles(t, dt);
  if (tp.fg) { ctx.save(); tp.fg(t); ctx.restore(); }

  // footer
  ctx.fillStyle = tp.footInk || tp.ink; font(26, 800); shadow(tp.text);
  center('🎧 Listen & dedicate: ' + location.host, H - 58);
  shadow(null);
  if (recording && !thumb) {
    const p = Math.min(1, (performance.now() - recStart) / (lenSec * 1000));
    ctx.fillStyle = '#ffffff40'; ctx.fillRect(0, H - 10, W, 10);
    ctx.fillStyle = tp.accent; ctx.fillRect(0, H - 10, W * p, 10);
  }
}
