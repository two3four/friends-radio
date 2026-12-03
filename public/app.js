/* FRIENDS RADIO - static client on Firebase (Realtime Database + Auth). Free on Vercel + Firebase Spark plan. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, initializeAuth, inMemoryPersistence, onAuthStateChanged, signInAnonymously,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut,
  linkWithCredential, linkWithPopup, signInWithPopup, signInWithCredential,
  EmailAuthProvider, GoogleAuthProvider,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase, ref, push, set, update, remove, get, onValue, onChildAdded, onChildRemoved,
  query, orderByChild, equalTo, limitToLast, onDisconnect, serverTimestamp, runTransaction,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
import { firebaseConfig } from './firebase-config.js';
import { openStatusVideo } from './status-video.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

const AVATARS = ['😎','🦄','🐼','🦊','🐸','🐯','🐵','🐙','👽','🤖','🦁','🐨','🐶','🐱','🐰','🐻','👑','💃','🕺','🥳','🔥','⭐','🌸','🎸'];
const QUICK = ['😂','🤣','😍','🥰','😘','😎','🤩','🥳','😭','😅','🙏','👏','🔥','💯','❤️','💜','💖','🎶','🎵','🎧','📻','🕺','💃','🎉','✨','👍','😜','🤔','😴','🙌'];
const REACTS = ['❤️','😂','🔥','👏','😮','😢','🎶','💯'];
const DJ_EMAIL_DOMAIN = 'dj.friendsradio.example.com'; // DJs log in with a name; this turns it into a login id

// ---------- app state ----------
let auth, db;
let uid = null;            // current Firebase user id
let me = null;             // { name, nick, avatar }
let role = null;           // 'admin' | 'dj' | null
let myDjName = '';
let state = { station: {}, onAir: {} };
let dedications = [];
let dedicationsLoadedAt = 0;
let presence = {};
let reactions = {};
let djs = {};
let admins = undefined;    // undefined = not loaded yet, null = no owner yet
let typingData = {};
let serverOffset = 0;
let vibeSeen = null;
const messagesById = new Map();
const unsubs = [];
let listening = false;

// accounts & credits
let currentUser = null;
let settings = {};         // { creditsEnabled }
let myBalance = 0;
let myLog = [];
let allUsers = {};         // admin only: registered members
let allWallets = {};       // admin only
let adminLog = [];         // admin only
const userUnsubs = [];
const adminUnsubs = [];
const isMember = () => !!(currentUser && !currentUser.isAnonymous);
const isDjAccount = () => !!(currentUser && currentUser.email && currentUser.email.endsWith('@' + DJ_EMAIL_DOMAIN));

// ---------- helpers ----------
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const fmtTime = (ts) => (typeof ts === 'number' ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
const emojiOnly = (s) => s.length <= 16 && /^[\p{Extended_Pictographic}\p{Emoji_Component}‍️\s]+$/u.test(s);
const clean = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
const now = () => Date.now() + serverOffset;
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};
let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2800);
}
function friendlyError(e) {
  const code = (e && (e.code || e.message)) || '';
  if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(code)) return 'Wrong name/email or password';
  if (/weak-password/.test(code)) return 'Password must be at least 6 characters';
  if (/email-already-in-use/.test(code)) return 'That account already exists with a different password';
  if (/operation-not-allowed/.test(code)) return 'Turn on Email/Password sign-in in Firebase → Authentication';
  if (/admin-restricted-operation/.test(code)) return 'Turn on Anonymous sign-in in Firebase → Authentication';
  if (/too-many-requests/.test(code)) return 'Too many tries. Wait a minute and try again';
  if (/network/.test(code)) return 'Network problem. Check your internet';
  if (/PERMISSION_DENIED|permission/i.test(code)) return 'Not allowed (check the database rules in Firebase)';
  if (/popup-closed-by-user|cancelled-popup-request/.test(code)) return 'Sign-in window was closed';
  if (/popup-blocked/.test(code)) return 'Your browser blocked the sign-in window. Allow pop-ups and try again';
  if (/unauthorized-domain/.test(code)) return 'Add this website to Firebase → Authentication → Settings → Authorized domains';
  if (/credential-already-in-use/.test(code)) return 'That account is already used. Try "Sign in" instead';
  return 'Something went wrong: ' + code;
}
function djEmail(name) {
  let slug = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug) slug = 'dj-' + [...name].map((c) => c.codePointAt(0).toString(36)).join('');
  return `${slug.slice(0, 50)}@${DJ_EMAIL_DOMAIN}`;
}
let busyFlag = false;
async function busy(fn) {
  if (busyFlag) return;
  busyFlag = true;
  try { return await fn(); } finally { busyFlag = false; }
}

// ================= JOIN SCREEN =================
let chosenAvatar = AVATARS[0];
const saved = store.get('fr-profile');
// Google sign-in only (DJs use their DJ login). Firebase keeps people signed in, so a refresh goes straight in.
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const remembered = !!(saved && saved.name && saved.nick && store.get('fr-signed-in'));
if (remembered) $('#joinScreen').hidden = true;          // no flash of the join screen
// step 1: "Sign in with Google"   step 2: pick name / nickname / avatar (first time only)
function showJoin(step) {
  $('#joinStep1').hidden = step !== 1;
  $('#joinStep2').hidden = step !== 2;
  $('#joinScreen').hidden = false;
}
function autoRejoin() {        // DJ accounts: their profile lives on this device
  if (me || !uid) return false;
  if (!(saved && saved.name && saved.nick)) return false;
  const err = joinWith({ name: saved.name, nick: saved.nick, avatar: saved.avatar || AVATARS[0] }, true);
  if (err) { showJoin(2); $('#joinErr').textContent = err; return false; }
  return true;
}
if (saved) {
  $('#jName').value = saved.name || '';
  $('#jNick').value = saved.nick || '';
  if (saved.avatar) chosenAvatar = saved.avatar;
}
AVATARS.forEach((a) => {
  const b = el('button', a === chosenAvatar ? 'sel' : '', a);
  b.type = 'button';
  b.onclick = () => {
    chosenAvatar = a;
    $$('#avatarGrid button').forEach((x) => x.classList.toggle('sel', x === b));
  };
  $('#avatarGrid').append(b);
});

$('#joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const err = joinWith({ name: clean($('#jName').value, 30), nick: clean($('#jNick').value, 20), avatar: chosenAvatar });
  if (err) $('#joinErr').textContent = err;
});
$('#joinGoogle').addEventListener('click', () => $('#googleBtn').click());
$('#joinDj').addEventListener('click', () => { $('#booth').classList.add('over-join'); $('#booth').hidden = false; renderBooth(); });
$('#joinSwitch').addEventListener('click', () => busy(async () => {
  await leavePresence();
  store.set('fr-signed-in', false);
  try { await signOut(auth); } catch { /* ignore */ }
  location.reload();
}));

// Returns an error message, or '' when joined.
function joinWith(profile, quiet = false) {
  if (!profile.name || !profile.nick) return 'Please enter your name and a nickname';
  if (!uid) return 'Still connecting… try again in a second';
  const taken = Object.entries(presence).some(([k, p]) => k !== uid && p.nick && p.nick.toLowerCase() === profile.nick.toLowerCase());
  if (taken) return `"${profile.nick}" is already in the room. Pick another nickname`;
  me = profile;
  store.set('fr-profile', profile);
  store.set('fr-joined-until', Date.now() + REMEMBER_MS);
  updateRole();
  goOnline();
  saveMemberProfile();
  renderAccount();
  $('#joinErr').textContent = '';
  $('#joinScreen').hidden = true;
  if (!quiet) $('#chatInput').focus();      // no keyboard pop-up when we rejoin by ourselves
  rerenderMessages();
  renderSpotlight();
  bumpStreak();
  return '';
}

// ================= FIREBASE START =================
function showSetup(msg) {
  const b = $('#setupBanner');
  b.textContent = msg;
  b.hidden = false;
}

if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.databaseURL) {
  showSetup('⚙️ Almost ready! The owner still needs to connect Firebase. Paste your Firebase config into firebase-config.js (see README).');
  $('#joinBtn').disabled = true;
  $('#joinGoogle').disabled = true;
  renderRadio();
} else {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getDatabase(app);
  onAuthStateChanged(auth, async (user) => {
    if (user && user.isAnonymous) {          // an old guest session: guests are no longer allowed
      try { await signOut(auth); } catch { /* ignore */ }
      return;
    }
    if (!user) {
      store.set('fr-signed-in', false);
      if (uid || me) { location.reload(); return; }      // signed out: start clean
      showJoin(1);
      return;
    }
    store.set('fr-signed-in', true);
    uid = user.uid;
    currentUser = user;
    $('#booth').classList.remove('over-join');
    if (!listening) attachListeners();
    updateRole(true);
    if (me) goOnline();
    else if (isDjAccount() && !autoRejoin()) {
      if (!$('#jName').value) $('#jName').value = (user.email || '').split('@')[0].slice(0, 30);
      showJoin(2);
    }
    attachUserListeners();
    saveMemberProfile();
    tryClaimOwner();
  });
}

function watch(r, cb) {
  unsubs.push(onValue(r, cb, (err) => { console.warn('listener stopped', err); detachAll(); }));
}
function detachAll() {
  unsubs.splice(0).forEach((off) => off());
  listening = false;
}

function attachListeners() {
  setTimeout(attachMicListeners, 0);
  listening = true;
  vibeSeen = null;
  watch(ref(db, '.info/serverTimeOffset'), (s) => { serverOffset = s.val() || 0; });
  watch(ref(db, '.info/connected'), (s) => {
    if (s.val()) { if (me) goOnline(); }
    else if (me) toast('Connection lost… reconnecting 🔄');
  });
  watch(ref(db, 'station'), (s) => { state.station = s.val() || {}; loadedRadio.station = true; renderRadio(); bootRadio(); });
  watch(ref(db, 'onAir'), (s) => { state.onAir = s.val() || {}; loadedRadio.onAir = true; renderRadio(); bootRadio(); });
  watch(ref(db, 'presence'), (s) => { presence = s.val() || {}; renderOnline(); });
  watch(ref(db, 'typing'), (s) => { typingData = s.val() || {}; renderTyping(); setTimeout(renderTyping, 4200); });
  watch(query(ref(db, 'dedications'), orderByChild('ts'), limitToLast(100)), (s) => {
    dedications = [];
    s.forEach((c) => { dedications.push({ id: c.key, ...c.val() }); });
    if (!dedicationsLoadedAt) dedicationsLoadedAt = Date.now();
    checkForMe();
    renderDedications();
  });
  watch(ref(db, 'reactions'), (s) => { reactions = s.val() || {}; refreshAllReactions(); });
  watch(ref(db, 'djs'), (s) => { djs = s.val() || {}; updateRole(); renderDjList(); });
  watch(ref(db, 'admins'), (s) => { admins = s.val(); updateRole(); });
  watch(ref(db, 'settings'), (s) => {
    settings = s.val() || {};
    document.body.classList.toggle('credits-on', !!settings.creditsEnabled);
    renderAccount();
    renderCreditsAdmin();
  });
  watch(ref(db, 'vibes'), (s) => {
    const v = s.val() || {};
    if (vibeSeen) {
      Object.entries(v).forEach(([k, x]) => { if (x && vibeSeen[k] !== x.ts) floatEmoji(x.emoji); });
    }
    vibeSeen = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x && x.ts]));
  });

  $('#messages').textContent = '';
  messagesById.clear();
  const q = query(ref(db, 'messages'), orderByChild('ts'), limitToLast(150));
  unsubs.push(onChildAdded(q, (c) => addMessage({ id: c.key, ...c.val() }), () => detachAll()));
  unsubs.push(onChildRemoved(q, (c) => removeMessageEl(c.key)));
}

// ---------- presence & roles ----------
function goOnline() {
  if (!uid || !me || !db) return;
  const p = ref(db, `presence/${uid}`);
  onDisconnect(p).remove();
  onDisconnect(ref(db, `typing/${uid}`)).remove();
  set(p, { nick: me.nick, name: me.name, avatar: me.avatar, dj: !!role, member: isMember(), ts: serverTimestamp() })
    .catch((e) => console.warn('presence', e));
}
async function leavePresence() {
  if (!uid) return;
  try { await remove(ref(db, `presence/${uid}`)); } catch { /* ignore */ }
}
function updateRole(force) {
  const isAdmin = !!(admins && uid && admins[uid] === true);
  const djRec = uid ? djs[uid] : null;
  const newRole = isAdmin ? 'admin' : djRec ? 'dj' : null;
  myDjName = djRec ? djRec.name : (me ? me.nick : 'Owner');
  if (newRole !== role || force) {
    const wasAdmin = role === 'admin';
    role = newRole;
    document.body.classList.toggle('is-dj', !!role);
    if (me) goOnline();
    if ((role === 'admin') !== wasAdmin || force) attachAdminListeners();
  }
  renderBooth();
  renderAccount();
  if (micQueue) renderMic();
}

// ================= RADIO =================
const audio = new Audio();
audio.preload = 'none';
audio.volume = 0.8;
let playing = false;
let wantPlay = false, playingUrl = '', retryT = null, retryN = 0, wasLive = false, lastT = -1, stuckFor = 0;
// When no DJ is on air (or the DJ's laptop is off and the stream is dead), listeners hear HUM FM 106.2 instead.
const FM = { name: 'HUM FM 106.2', url: 'https://server.mediacast4u.stream/8002/stream' };
let ourFailAt = 0, failedUrl = '';
function ourUrl() { const oa = state.onAir || {}, st = state.station || {}; return oa.live && st.streamUrl ? st.streamUrl : ''; }
function sourceUrl() { const u = ourUrl(); return u && !(ourFailAt && failedUrl === u) ? u : FM.url; }
const onFM = () => playingUrl === FM.url;

// The radio starts by itself when the app opens. Browsers only allow sound after the first tap,
// so if it is blocked we start on the first tap anywhere (joining counts). Pausing is remembered.
const loadedRadio = { station: false, onAir: false };
let booted = false, tapArmed = false;
const radioOff = () => { try { return localStorage.getItem('fr-radio-off') === '1'; } catch { return false; } };
const setRadioOff = (v) => { try { v ? localStorage.setItem('fr-radio-off', '1') : localStorage.removeItem('fr-radio-off'); } catch {} };
function bootRadio() {
  if (booted || !loadedRadio.station || !loadedRadio.onAir) return;
  booted = true;
  if (!radioOff()) { wantPlay = true; retryN = 0; startAudio(); renderRadio(); }
}
function armTapToStart() {
  if (tapArmed) return;
  tapArmed = true;
  $('#playerHint').textContent = '👆 Tap anywhere to start the radio';
  const go = (e) => {
    if (e.target.closest && e.target.closest('#playBtn')) return;      // the play button handles itself
    document.removeEventListener('pointerdown', go, true);
    document.removeEventListener('keydown', go, true);
    tapArmed = false;
    if (!wantPlay && !radioOff()) { wantPlay = true; retryN = 0; startAudio(); renderRadio(); }
  };
  document.addEventListener('pointerdown', go, true);
  document.addEventListener('keydown', go, true);
}

function renderRadio() {
  const oa = state.onAir || {};
  const st = state.station || {};
  $('#stationName').textContent = (st.name || 'Friends Radio').toUpperCase();
  baseTitle = `${oa.live ? '🔴 ' : ''}${st.name || 'FRIENDS RADIO'}`;
  applyTitle();
  const badge = $('#onAirBadge');
  badge.className = 'badge ' + (oa.live ? 'live' : 'off');
  badge.textContent = oa.live ? '● ON AIR' : 'OFF AIR';
  $('#djName').textContent = oa.live ? `🎧 DJ ${oa.djName}` : 'No DJ live right now';
  $('#showName').textContent = oa.showName || '';
  const fmNow = wantPlay ? onFM() : sourceUrl() === FM.url;
  $('#nowPlaying').textContent = fmNow ? `📻 ${FM.name} — while our DJ is away` : (oa.nowPlaying || '—');
  $('#playBtn').disabled = false;
  $('#playBtn').classList.toggle('cta', !wantPlay);
  if (!wantPlay && !tapArmed) $('#playerHint').textContent = fmNow ? `Tap ▶ to listen — ${FM.name} plays until our DJ is back` : '🔴 LIVE now — tap ▶ to listen!';
  // Follow the right source: our DJ when live (and their new link), otherwise HUM FM.
  if (wantPlay && sourceUrl() !== playingUrl) { retryN = 0; startAudio(); }
  wasLive = !!oa.live;
  renderBooth();
}

// ---------- player: keeps trying while the listener wants to listen ----------
function stopAudio() {
  clearTimeout(retryT); retryT = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  playing = false; playingUrl = '';
  $('#playBtn').textContent = '▶';
  $('#eq').classList.remove('on');
}
async function startAudio() {
  const url = sourceUrl();
  if (!wantPlay) return;
  clearTimeout(retryT); retryT = null;
  playingUrl = url; lastT = -1; stuckFor = 0;
  audio.dataset.for = url;
  audio.src = url + (url.includes('?') ? '&' : '?') + 't=' + Date.now();
  $('#playBtn').textContent = '❚❚';
  $('#playerHint').textContent = retryN ? 'Reconnecting to the radio…' : 'Connecting to the radio…';
  try {
    await audio.play();
    if (!wantPlay || playingUrl !== url) return;
    playing = true; retryN = 0;
    $('#eq').classList.add('on');
    $('#playerHint').textContent = url === FM.url ? `📻 Playing ${FM.name} — we switch to our DJ as soon as they are live` : '🎶 You are listening live';
    renderRadio();
  } catch (e) {
    if (e && e.name === 'NotAllowedError') { wantPlay = false; stopAudio(); renderRadio(); armTapToStart(); return; }
    scheduleRetry(url);
  }
}
function scheduleRetry(failed) {
  if (!wantPlay) return;
  if ((failed && failed !== playingUrl) || retryT) return;     // stale error, or a retry is already planned
  playing = false;
  $('#eq').classList.remove('on');
  retryN++;
  // our stream keeps failing (e.g. the DJ's laptop is off): play HUM FM for now, try ours again in a minute
  if (playingUrl && playingUrl !== FM.url && retryN >= 3) { ourFailAt = Date.now(); failedUrl = playingUrl; retryN = 0; startAudio(); return; }
  const wait = Math.min(15000, 2000 * retryN);
  $('#playerHint').textContent = `Radio not reachable right now — trying again in ${Math.round(wait / 1000)} s… (tap ❚❚ to stop)`;
  clearTimeout(retryT);
  retryT = setTimeout(startAudio, wait);
}
$('#playBtn').addEventListener('click', () => {
  if (wantPlay) { wantPlay = false; retryN = 0; setRadioOff(true); stopAudio(); renderRadio(); return; }
  wantPlay = true; retryN = 0; setRadioOff(false);
  startAudio();
  renderRadio();
});
audio.addEventListener('error', () => { if (wantPlay && audio.getAttribute('src')) scheduleRetry(audio.dataset.for); });
audio.addEventListener('ended', () => { if (wantPlay) scheduleRetry(audio.dataset.for); });
// Every 20 s: switch back to our DJ once their stream is worth another try.
// While on HUM FM because our stream failed, quietly check it in the background and switch back when it answers.
setInterval(async () => {
  if (!wantPlay) return;
  const u = ourUrl();
  if (u && ourFailAt && failedUrl === u) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
    try { const res = await fetch(u + (u.includes('?') ? '&' : '?') + 'probe=' + Date.now(), { signal: ctl.signal }); ctl.abort(); if (res.ok) ourFailAt = 0; } catch {}
    clearTimeout(t);
  }
  if (sourceUrl() !== playingUrl) { retryN = 0; startAudio(); }
}, 20000);
// Watchdog: if the sound freezes for ~12 s (dropped connection), reconnect.
setInterval(() => {
  if (!wantPlay || !playing) return;
  if (audio.currentTime === lastT) stuckFor += 4; else stuckFor = 0;
  lastT = audio.currentTime;
  if (stuckFor >= 12) { stuckFor = 0; retryN = Math.max(retryN, 1); startAudio(); }
}, 4000);
$('#volume').addEventListener('input', (e) => { audio.volume = +e.target.value; });

// ---------- vibes ----------
let lastVibe = 0;
$$('.vibe').forEach((b) => b.addEventListener('click', () => {
  if (!me || !uid || Date.now() - lastVibe < 300) return;
  lastVibe = Date.now();
  set(ref(db, `vibes/${uid}`), { emoji: b.dataset.e, ts: Date.now() }).catch(() => {});
}));
function floatEmoji(emoji) {
  const f = el('span', 'floater', emoji);
  f.style.left = (5 + Math.random() * 90) + 'vw';
  f.style.setProperty('--drift', (Math.random() * 120 - 60) + 'px');
  $('#vibeLayer').append(f);
  setTimeout(() => f.remove(), 3100);
}

// ================= CHAT =================
function nearBottom() {
  const m = $('#messages');
  return m.scrollHeight - m.scrollTop - m.clientHeight < 120;
}
function scrollBottom() { const m = $('#messages'); m.scrollTop = m.scrollHeight; }

function renderReactions(container, msgId) {
  container.textContent = '';
  Object.entries(reactions[msgId] || {}).forEach(([emoji, who]) => {
    const nicks = Object.values(who || {});
    if (!nicks.length) return;
    const b = el('button', uid && who[uid] ? 'me' : '', `${emoji} ${nicks.length}`);
    b.type = 'button';
    b.title = nicks.join(', ');
    b.onclick = () => toggleReaction(msgId, emoji);
    container.append(b);
  });
}
function refreshAllReactions() {
  renderSpotReacts();
  $$('#messages .msg.chat').forEach((n) => {
    const r = n.querySelector('.reactions');
    if (r) renderReactions(r, n.dataset.id);
  });
}
function toggleReaction(msgId, emoji) {
  if (!me || !uid) return;
  const r = ref(db, `reactions/${msgId}/${emoji}/${uid}`);
  const mine = reactions[msgId] && reactions[msgId][emoji] && reactions[msgId][emoji][uid];
  (mine ? remove(r) : set(r, me.nick)).catch((e) => toast(friendlyError(e)));
}

// Same person, within 5 minutes: show the bubble without repeating avatar and name.
const isCont = (m, prev) => !!(prev && prev.type === 'chat' && m.type === 'chat' && prev.uid === m.uid && (m.ts - prev.ts) < 5 * 60000);
function buildMessage(m, prev) {
  const root = el('div', 'msg ' + (m.type === 'dedication' ? 'note' : m.type));
  root.dataset.id = m.id;

  if (m.type === 'system') {
    root.textContent = m.text;
    // the radio card already shows what's playing: keep these shout-outs out of the chat
    if (/^🎶 Now playing/.test(m.text || '')) root.hidden = true;
  } else if (m.type === 'announce') {
    root.append(el('div', 'ann-h', `📢 ANNOUNCEMENT · DJ ${m.djName}`), el('div', '', m.text));
  } else if (m.type === 'dedication') {
    // slim one-liner; the full card lives in the Dedications tab
    root.append(`💌 `, el('b', '', m.nick), ' dedicated ', el('b', '', m.song), ' to ', el('b', '', shortTo(m.to)));
    root.title = m.message ? `“${m.message}”` : 'See all dedications';
    root.onclick = () => setTab('dedList');
  } else {
    if (uid && m.uid === uid) root.classList.add('mine');
    if (isCont(m, prev)) root.classList.add('cont');
    const body = el('div', 'msg-body');
    const meta = el('div', 'meta');
    const nick = el('span', 'nick', m.nick);
    if (m.name) nick.title = m.name;
    meta.append(nick);
    if (m.dj) meta.append(el('span', 'djtag', '🎧 DJ'));
    else if (m.member) meta.append(el('span', 'membertag', '✓'));
    meta.append(el('span', 'time', fmtTime(m.ts)));
    const text = m.text || '';
    const bubble = el('div', 'bubble' + (emojiOnly(text) ? ' emoji-only' : ''), text);
    const reacts = el('div', 'reactions');
    renderReactions(reacts, m.id);
    body.append(meta, bubble, reacts);
    root.append(el('div', 'avatar', m.avatar), body);
  }

  const tools = el('div', 'msg-tools');
  if (m.type === 'chat') {
    const rb = el('button', '', '😊');
    rb.type = 'button'; rb.title = 'React';
    rb.onclick = (e) => openReactBar(e, m.id);
    tools.append(rb);
  }
  const del = el('button', 'del', '🗑');
  del.type = 'button'; del.title = 'Delete (DJ)';
  del.onclick = () => {
    update(ref(db), { [`messages/${m.id}`]: null, [`reactions/${m.id}`]: null }).catch((e) => toast(friendlyError(e)));
  };
  tools.append(del);
  root.append(tools);
  return root;
}
// Chat shows only people talking (and DJ announcements). Automatic notices
// (dedications, on air / off air) go to one "latest activity" line above it.
const inChat = (m) => m.type === 'chat' || m.type === 'announce';
let activityTs = 0, activityMsg = null;
function noteActivity(m) {
  if (m.type === 'system' && /^🎶 Now playing/.test(m.text || '')) return;   // the radio card shows this
  if ((m.ts || 0) < activityTs) return;
  activityTs = m.ts || 0; activityMsg = m;
  const box = $('#activity');
  $('#activityText').textContent = m.type === 'dedication'
    ? `💌 ${m.nick} dedicated “${m.song}” to ${shortTo(m.to)}`
    : m.text;
  $('#activityTime').textContent = fmtTime(m.ts);
  box.hidden = false;
  box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash');
}
$('#activity').addEventListener('click', () => { if (activityMsg && activityMsg.type === 'dedication') setTab('dedList'); });
function lastChatMsg() {
  let prev = null;
  for (const x of messagesById.values()) if (inChat(x)) prev = x;
  return prev;
}
function addMessage(m) {
  countUnread(m);
  if (!inChat(m)) { messagesById.set(m.id, m); noteActivity(m); return; }
  const stick = nearBottom();
  const prev = lastChatMsg();                          // last message shown
  messagesById.set(m.id, m);
  $('#messages').append(buildMessage(m, prev));
  if (stick || (uid && m.uid === uid)) scrollBottom();
  if (m.uid && typingData[m.uid]) { delete typingData[m.uid]; renderTyping(); }
}
function removeMessageEl(id) {
  messagesById.delete(id);
  const n = document.querySelector(`.msg[data-id="${CSS.escape(id)}"]`);
  if (n) n.remove();
}
function rerenderMessages() {
  const box = $('#messages');
  box.textContent = '';
  let prev = null;
  messagesById.forEach((m) => { if (inChat(m)) { box.append(buildMessage(m, prev)); prev = m; } });
  scrollBottom();
}

let lastSend = 0;
$('#chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#chatInput');
  const text = clean(input.value, 500);
  if (!text || !me || !uid) return;
  if (Date.now() - lastSend < 400) { toast('Slow down a little 🙂'); return; }
  lastSend = Date.now();
  input.value = '';
  $('#pickerPop').hidden = true;
  try {
    await push(ref(db, 'messages'), {
      type: 'chat', uid, nick: me.nick, name: me.name, avatar: me.avatar, dj: !!role, member: isMember(), text, ts: serverTimestamp(),
    });
    remove(ref(db, `typing/${uid}`)).catch(() => {});
  } catch (err) {
    toast(friendlyError(err));
    input.value = text;
  }
});

function insertAtCursor(text) {
  const input = $('#chatInput');
  const s = input.selectionStart ?? input.value.length;
  const e2 = input.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, s) + text + input.value.slice(e2);
  input.focus();
  const pos = s + text.length;
  input.setSelectionRange(pos, pos);
}
QUICK.forEach((q) => {
  const b = el('button', '', q);
  b.type = 'button';
  b.onmousedown = (e) => e.preventDefault();       // keep the keyboard open
  b.onclick = () => insertAtCursor(q);
  $('#quickEmojis').append(b);
});
// quick emojis only while typing, so the chat stays calm
let composeT = null;
$('#chatInput').addEventListener('focus', () => { clearTimeout(composeT); $('section.chat').classList.add('composing'); });
$('#chatInput').addEventListener('blur', () => { composeT = setTimeout(() => $('section.chat').classList.remove('composing'), 200); });

// full emoji picker (all emojis, search, skin tones)
$('#emojiBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  $('#pickerPop').hidden = !$('#pickerPop').hidden;
});
$('#picker').addEventListener('emoji-click', (e) => insertAtCursor(e.detail.unicode));
document.addEventListener('click', (e) => {
  if (!$('#pickerPop').hidden && !e.target.closest('#pickerPop') && e.target.id !== 'emojiBtn') $('#pickerPop').hidden = true;
  if (!$('#reactBar').hidden && !e.target.closest('#reactBar')) $('#reactBar').hidden = true;
});

// reaction popup
let reactTarget = null;
REACTS.forEach((r) => {
  const b = el('button', '', r);
  b.type = 'button';
  b.onclick = () => { if (reactTarget) toggleReaction(reactTarget, r); $('#reactBar').hidden = true; };
  $('#reactBar').append(b);
});
function openReactBar(e, id) {
  e.stopPropagation();
  reactTarget = id;
  const bar = $('#reactBar');
  bar.hidden = false;
  const rect = e.currentTarget.getBoundingClientRect();
  const w = bar.offsetWidth;
  bar.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.right - w)) + 'px';
  bar.style.top = Math.max(8, rect.top - 50) + 'px';
}

// typing indicator
let lastTyping = 0;
$('#chatInput').addEventListener('input', () => {
  if (me && uid && Date.now() - lastTyping > 2000) {
    lastTyping = Date.now();
    set(ref(db, `typing/${uid}`), now()).catch(() => {});
  }
});
function renderTyping() {
  const t = now();
  const list = Object.entries(typingData)
    .filter(([k, ts]) => k !== uid && t - ts < 4000 && presence[k])
    .map(([k]) => presence[k].nick);
  $('#typing').textContent = list.length === 0 ? '' :
    list.length === 1 ? `${list[0]} is typing…` : `${list.slice(0, 2).join(', ')}${list.length > 2 ? ' +' + (list.length - 2) : ''} are typing…`;
}

// ================= ONLINE =================
function renderOnline() {
  if (!$('#dedModal').hidden && !$('#dedForm').hidden) renderPicker();   // keep the people list fresh
  const list = Object.values(presence).filter((u) => u && u.nick);
  $('#listenerCount').textContent = `👥 ${list.length} online`;
  $('#onlineTabCount').textContent = list.length ? String(list.length) : '';
  const box = $('#onlineList');
  box.textContent = '';
  if (!list.length) { box.append(el('div', 'empty', 'Nobody here yet')); return; }
  list.sort((a, b) => (!!b.dj - !!a.dj) || a.nick.localeCompare(b.nick)).forEach((u) => {
    const row = el('div', 'user-row');
    const info = el('div');
    const top = el('div');
    top.append(el('b', '', u.nick));
    if (u.dj) { top.append(' '); top.append(el('span', 'djtag', '🎧 DJ')); }
    else if (u.member) { top.append(' '); top.append(el('span', 'membertag', '✓ member')); }
    info.append(top, el('div', 'muted small', u.name));
    row.append(el('div', 'avatar', u.avatar), info);
    box.append(row);
  });
}

// ================= DEDICATIONS =================
let lastDed = 0;
$('#dedForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!me || !uid) return;
  const d = {
    song: clean($('#dSong').value, 80), artist: clean($('#dArtist').value, 60),
    to: clean($('#dTo').value, 40), message: clean($('#dMsg').value, 200),
  };
  const shortVal = d.to;
  const many = [...picked.keys()].filter((k) => k !== '*').length > 1 && !picked.has('*');
  if (many) d.to = fullNames([...picked.values()]);     // every picked name (the box only shows a short version)
  if (!d.song || !d.to) { $('#dedErr').textContent = 'Song and "dedicate to" are required'; return; }
  if (Date.now() - lastDed < 15000) { $('#dedErr').textContent = 'One dedication every 15 seconds please 💌'; return; }
  try {
    const dRef = push(ref(db, 'dedications'));
    try { await set(dRef, { uid, from: me.nick, avatar: me.avatar, ...d, status: 'pending', ts: serverTimestamp() }); }
    catch (err) {      // database rules not updated yet: they only allow 40 characters - send the short version
      if (d.to === shortVal) throw err;
      d.to = shortVal;
      await set(dRef, { uid, from: me.nick, avatar: me.avatar, ...d, status: 'pending', ts: serverTimestamp() });
    }
    await push(ref(db, 'messages'), {
      type: 'dedication', uid, nick: me.nick, avatar: me.avatar, ...d, dedicationId: dRef.key, ts: serverTimestamp(),
    });
    lastDed = Date.now();
    $('#dedErr').textContent = '';
    e.target.reset();
    picked.clear();
    showDedDone({ ...d, from: me.nick });
  } catch (err) {
    $('#dedErr').textContent = friendlyError(err);
  }
});

// "I dedicated a song to you" — ready-made WhatsApp message, the sender just picks the person.
function waText(d) {
  const station = (state.station && state.station.name) || 'Friends Radio';
  const song = `🎵 "${d.song}"${d.artist ? ' by ' + d.artist : ''}`;
  const msg = d.message ? `
“${d.message}”` : '';
  if (uid && d.uid === uid) {           // the person who dedicated it
    return `Hey ${d.to}! 💌 Check this out — I dedicated a song to you on ${station}
${song}${msg}

Listen live 👉 ${location.origin}/`;
  }
  return `Check this out 💌 On ${station} we dedicate songs to each other!
${d.from} dedicated ${song} to ${d.to}${msg}`
    + `

Listen live and dedicate a song to your friends 👉 ${location.origin}/`;
}
function inviteText() {
  const station = (state.station && state.station.name) || 'Friends Radio';
  return `🎧 Join me on ${station}! We chat, listen live and dedicate songs to each other 💌
👉 ${location.origin}/`;
}
const openWa = (text) => window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
function shareWhatsApp(d) { if (d) openWa(waText(d)); }
$('#shareApp').addEventListener('click', () => openWa(inviteText()));
let doneDed = null;
function showDedDone(d) {
  doneDed = d;
  $('#dedForm').hidden = true;
  $('#dedDone').hidden = false;
  $('#dedDoneTo').textContent = shortTo(d.to);
}
$('#dedWa').addEventListener('click', () => doneDed && shareWhatsApp(doneDed));
$('#dedDoneClose').addEventListener('click', () => { $('#dedModal').hidden = true; });

// ---------- pick people for a dedication (online now + people seen in chat / dedications) ----------
const picked = new Map();          // lowercased nick -> nick ('*' = everyone)
function peopleList() {
  const map = new Map();
  const mine = me && me.nick ? me.nick.toLowerCase() : '';
  const add = (nick, avatar, online) => {
    nick = clean(nick, 20); if (!nick) return;
    const k = nick.toLowerCase(); if (k === mine) return;
    const cur = map.get(k);
    if (cur) { cur.online = cur.online || online; if (!cur.avatar && avatar) cur.avatar = avatar; }
    else map.set(k, { nick, avatar: avatar || '', online });
  };
  Object.values(presence).forEach((p) => p && add(p.nick, p.avatar, true));
  messagesById.forEach((m) => { if (m.type === 'chat' || m.type === 'dedication') add(m.nick, m.avatar, false); });
  dedications.forEach((d) => add(d.from, d.avatar, false));
  return [...map.values()].sort((x, y) => (y.online - x.online) || x.nick.localeCompare(y.nick));
}
// "Ali, Sara & Bilal" - every name, for the database (the banner shows them all)
function fullNames(list) {
  const out = [];
  for (const n of list) {
    const next = [...out, n];
    const t = next.length === 1 ? next[0] : next.slice(0, -1).join(', ') + ' & ' + next[next.length - 1];
    if (t.length > 380) break;
    out.push(n);
  }
  const rest = list.length - out.length;
  if (rest) return out.join(', ') + ` & ${rest} more`;
  return out.length === 1 ? out[0] : out.slice(0, -1).join(', ') + ' & ' + out[out.length - 1];
}
const splitNames = (to) => String(to || '').split(/\s*,\s*|\s+&\s+/).map((x) => x.trim()).filter(Boolean);
// short form for small places (status video, list cards): "Ali, Sara & 6 more"
function shortTo(to) {
  const n = splitNames(to);
  if (n.length <= 3 && String(to).length <= 40) return to;
  const more = /^\d+ more$/.test(n[n.length - 1]) ? parseInt(n.pop(), 10) : 0;
  let k = Math.min(3, n.length);
  let t;
  do { t = `${n.slice(0, k).join(', ')} & ${n.length - k + more} more`; k--; } while (t.length > 40 && k >= 1);
  return t;
}
// Fills a "to" box: a few names as text, more than 4 as a moving banner of name chips
function fillNames(box, to, big) {
  const names = splitNames(to);
  box.textContent = '';
  box.classList.toggle('names-banner', names.length > 4);
  if (names.length <= 4) { box.textContent = `💖 ${to}`; return; }
  box.append(el('div', 'nb-count', `💖 ${names.length >= 2 && /^\d+ more$/.test(names[names.length - 1]) ? names.length - 1 + parseInt(names[names.length - 1], 10) : names.length} friends`));
  const lane = el('div', 'nb-lane'), track = el('div', 'nb-track');
  const chips = names.filter((x) => !/^\d+ more$/.test(x));
  for (let rep = 0; rep < 2; rep++) chips.forEach((n) => track.append(el('span', 'nb-chip', n)));
  track.style.setProperty('--nb-dur', Math.max(10, chips.length * (big ? 2.2 : 1.8)) + 's');
  lane.append(track); box.append(lane);
}
function namesText(list) {
  if (!list.length) return '';
  const join = (xs) => (xs.length === 1 ? xs[0] : xs.slice(0, -1).join(', ') + ' & ' + xs[xs.length - 1]);
  let t = join(list);
  for (let k = list.length - 1; t.length > 40 && k >= 1; k--) t = `${list.slice(0, k).join(', ')} & ${list.length - k} more`;
  return t.slice(0, 40);
}
function pickChip(p, on, onClick) {
  const b = el('button', 'pick-chip' + (on ? ' on' : '') + (p.online ? ' online' : ''));
  b.type = 'button';
  b.append(el('span', 'pc-av', p.avatar || '🙂'), el('span', 'pc-name', p.nick));
  if (p.online) b.title = 'Online now';
  b.onclick = onClick;
  return b;
}
function renderPicker() {
  const people = peopleList();
  const q = $('#pickSearch').value.trim().toLowerCase();
  $('#pickSearch').hidden = people.length < 9;
  const box = $('#pickList');
  box.textContent = '';
  box.append(pickChip({ nick: 'Everyone', avatar: '🌍' }, picked.has('*'), () => {
    const was = picked.has('*'); picked.clear(); if (!was) picked.set('*', 'everyone'); syncTo();
  }));
  people.filter((p) => !q || p.nick.toLowerCase().includes(q)).forEach((p) => {
    const k = p.nick.toLowerCase();
    box.append(pickChip(p, picked.has(k), () => {
      picked.delete('*');
      picked.has(k) ? picked.delete(k) : picked.set(k, p.nick);
      syncTo();
    }));
  });
  if (!people.length) box.append(el('span', 'muted small', 'No one else here yet — type a name below'));
  const n = [...picked.keys()].filter((k) => k !== '*').length;
  $('#pickCount').textContent = picked.has('*') ? 'everyone' : n ? `${n} selected` : '';
}
function syncTo() {
  $('#dTo').value = picked.has('*') ? 'everyone' : namesText([...picked.values()]);
  renderPicker();
}
$('#pickSearch').addEventListener('input', renderPicker);
$('#pickSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
$('#dTo').addEventListener('input', () => { if (picked.size) { picked.clear(); renderPicker(); } });   // typing your own name(s)

const STATUS_TEXT = { pending: 'in queue', playing: 'on air now', played: 'played', skipped: 'skipped' };
function renderDedications() {
  const box = $('#dedList');
  box.textContent = '';
  // on air first, then waiting (oldest first), then finished (newest first)
  const order = { playing: 0, pending: 1, played: 2, skipped: 3 };
  const list = [...dedications].sort((a, b) => (order[a.status] ?? 4) - (order[b.status] ?? 4) ||
    (a.status === 'pending' ? a.ts - b.ts : b.ts - a.ts));
  const open = dedications.filter((d) => d.status === 'pending' || d.status === 'playing').length;
  $('#dedTabCount').textContent = open ? String(open) : '';
  if (!list.length) box.append(el('div', 'empty', 'No dedications yet. Be the first — tap 💌 Dedicate a song'));
  list.forEach((d) => {
    const c = el('div', 'ded-card ' + d.status);
    const top = el('div', 'ded-top');
    const names = el('div', 'names');
    const toB = el('b', '', shortTo(d.to)); toB.title = d.to;
    names.append(`${d.avatar || '💌'} `, el('b', '', d.from), ' ➜ ', toB);
    top.append(names, el('span', 'status ' + d.status, STATUS_TEXT[d.status] || d.status));
    c.append(top, el('div', 'song', `🎵 ${d.song}${d.artist ? ' — ' + d.artist : ''}`));
    if (d.message) c.append(el('div', 'ded-msg', `“${d.message}”`));
    const btns = el('div', 'mini-row');
    {
      const mine = uid && d.uid === uid;
      const w = el('button', 'mini-btn wa', mine ? '💬 Send on WhatsApp' : '💬 Share');
      w.type = 'button'; w.title = mine ? `Tell ${d.to} about it` : 'Share this dedication on WhatsApp';
      w.onclick = () => shareWhatsApp(d);
      btns.append(w);
    }
    if (d.status === 'playing' || d.status === 'played') {
      const v = el('button', 'mini-btn', '🎬 Status video');
      v.type = 'button';
      v.onclick = () => openVideo(d);
      btns.append(v);
    }
    if (btns.children.length) c.append(btns);
    box.append(c);
  });
  renderQueue();
  renderSpotlight();
}

// ---------- dedication on air: short celebration, then a spotlight in the radio card ----------
let celebratedId = '', celebrateT = null, spotDed = null;
function renderSpotlight() {
  const d = dedications.find((x) => x.status === 'playing');
  spotDed = d || null;
  $('#spot').hidden = !d;
  if (!d) { closeCelebrate(); return; }
  $('#spotFrom').textContent = `${d.avatar || '💌'} ${d.from}`;
  fillNames($('#spotTo'), d.to, false);
  $('#spot').classList.toggle('spot-many', splitNames(d.to).length > 4);
  $('#spotSong').textContent = `🎵 ${d.song}${d.artist ? ' — ' + d.artist : ''}`;
  $('#spotMsg').textContent = d.message ? `“${d.message}”` : '';
  $('#spot').classList.toggle('for-me', forMe(d));
  renderSpotReacts();
  if (celebratedId !== d.id && $('#joinScreen').hidden) {     // not over the join screen; shows after joining
    const first = celebratedId === '' && dedicationsLoadedAt && Date.now() - dedicationsLoadedAt < 1500 && (Date.now() - (d.ts || 0)) > 5 * 60000;
    celebratedId = d.id;
    if (!first) showCelebrate(d);       // don't pop up for an old one already playing when the page opens
  }
}
function showCelebrate(d) {
  $('#celLabel').textContent = forMe(d) ? '🎁 THIS ONE IS FOR YOU!' : '💌 NOW PLAYING · SONG DEDICATION';
  $('#celebrate').classList.toggle('for-me', forMe(d));
  $('#celFrom').textContent = `${d.avatar || '💌'} ${d.from}`;
  fillNames($('#celTo'), d.to, true);
  $('#celSong').textContent = `🎵 ${d.song}${d.artist ? ' — ' + d.artist : ''}`;
  $('#celMsg').textContent = d.message ? `“${d.message}”` : '';
  $('#celebrate').hidden = false;
  for (let i = 0; i < 12; i++) setTimeout(() => floatEmoji(['💖', '💌', '🎶', '✨'][i % 4]), i * 130);
  clearTimeout(celebrateT);
  celebrateT = setTimeout(closeCelebrate, 8000);
}
function closeCelebrate() { clearTimeout(celebrateT); $('#celebrate').hidden = true; }
$('#celClose').addEventListener('click', closeCelebrate);
$('#celebrate').addEventListener('click', (e) => { if (e.target.id === 'celebrate') closeCelebrate(); });
$('#celVideo').addEventListener('click', () => { const d = spotDed; closeCelebrate(); if (d) openVideo(d); });
$('#spotVideo').addEventListener('click', () => spotDed && openVideo(spotDed));
$('#spotShare').addEventListener('click', () => shareWhatsApp(spotDed));
$('#celShare').addEventListener('click', () => shareWhatsApp(spotDed));

function openVideo(d) {
  openStatusVideo({ ...d, to: shortTo(d.to) }, {
    streamUrl: () => (state.station && state.station.streamUrl) || '',
    stationName: (state.station && state.station.name) || 'Friends Radio',
    toast,
  });
}

// ---------- dedicate-a-song sheet ----------
function openModal(id) { $(id).hidden = false; }
$$('.modal').forEach((m) => m.addEventListener('click', (e) => {
  if (e.target === m || e.target.closest('[data-close]')) m.hidden = true;
}));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $$('.modal').forEach((m) => { if (m.id !== 'svModal') m.hidden = true; }); closeCelebrate(); }
});
$('#openDedicate').addEventListener('click', () => {
  if (!me) { toast('Join first, then dedicate 💌'); return; }
  $('#dedForm').hidden = false; $('#dedDone').hidden = true;
  picked.clear(); $('#pickSearch').value = ''; renderPicker();
  openModal('#dedModal');
  setTimeout(() => $('#dSong').focus(), 50);
});

// ---------- tabs (on phones Chat is a tab too) ----------
function setTab(tab) {
  document.body.dataset.tab = tab;
  $$('#mainTabs .tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === tab));
  $$('.side .tab-body').forEach((b) => { b.hidden = b.id !== tab; });
}
$$('#mainTabs .tab').forEach((t) => t.addEventListener('click', () => setTab(t.dataset.tab)));
const phone = window.matchMedia('(max-width: 760px)');
setTab(phone.matches ? 'chat' : 'dedList');
phone.addEventListener('change', () => { if (!phone.matches && document.body.dataset.tab === 'chat') setTab('dedList'); });

// ================= DJ BOOTH =================
$('#openBooth').addEventListener('click', () => { $('#booth').hidden = false; renderBooth(); });
$('#closeBooth').addEventListener('click', () => { $('#booth').hidden = true; });
$('#booth').addEventListener('click', (e) => { if (e.target.id === 'booth') $('#booth').hidden = true; });

function renderBooth() {
  const loggedIn = !!role;
  $('#boothLogin').hidden = loggedIn;
  $('#boothControls').hidden = !loggedIn;
  $('#adminOnly').hidden = role !== 'admin';
  if (!loggedIn) return;
  $('#boothWho').textContent = myDjName;
  $('#boothRole').textContent = role === 'admin' ? 'OWNER' : 'DJ / RJ';
  const oa = state.onAir || {};
  $('#goLive').textContent = oa.live ? `🔴 LIVE as ${oa.djName} (update)` : 'Go LIVE';
  if (document.activeElement !== $('#stName')) $('#stName').value = state.station.name || '';
  if (document.activeElement !== $('#stUrl')) $('#stUrl').value = state.station.streamUrl || '';
  if (document.activeElement !== $('#npInput') && oa.nowPlaying) $('#npInput').value = oa.nowPlaying;
  renderQueue();
}

$('#loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  busy(async () => {
    const id = $('#loginId').value.trim();
    const pass = $('#loginPass').value;
    const email = id.includes('@') ? id : djEmail(id);
    $('#loginErr').textContent = '';
    await leavePresence();
    try {
      await signInWithEmailAndPassword(auth, email, pass);
      $('#loginPass').value = '';
      toast('🎧 Welcome to the booth!');
    } catch (err) {
      $('#loginErr').textContent = friendlyError(err);
      goOnline();
    }
  });
});

// The owner is fixed in the database rules (by email). When that account signs in,
// it registers itself as owner. For everyone else the database refuses, and we ignore that.
const ownerTried = new Set();
async function tryClaimOwner() {
  if (!db || !isMember() || isDjAccount() || !currentUser.emailVerified || ownerTried.has(uid)) return;
  if (admins && admins[uid] === true) return;
  ownerTried.add(uid);
  try {
    if ((await get(ref(db, `admins/${uid}`))).val() === true) return;
    await set(ref(db, `admins/${uid}`), true);
    toast('👑 Welcome, owner! The DJ Booth has all your controls.');
  } catch { /* not the owner account */ }
}

$('#logoutBtn').addEventListener('click', () => busy(async () => {
  store.set('fr-signed-in', false);
  await leavePresence();
  try { await signOut(auth); } catch { /* ignore */ }
  location.reload();
}));

async function boothCall(fn, okMsg) {
  try {
    await fn();
    $('#boothErr').textContent = '';
    if (okMsg) toast(okMsg);
    return true;
  } catch (err) {
    $('#boothErr').textContent = friendlyError(err);
    return false;
  }
}
const systemMsg = (text) => push(ref(db, 'messages'), { type: 'system', uid, text, ts: serverTimestamp() });

$('#goLive').addEventListener('click', () => boothCall(async () => {
  const showName = clean($('#showInput').value, 60);
  await set(ref(db, 'onAir'), {
    live: true, djName: myDjName.slice(0, 30), showName, nowPlaying: (state.onAir && state.onAir.nowPlaying) || '', ts: serverTimestamp(),
  });
  await systemMsg(`🔴 ON AIR: DJ ${myDjName} is live${showName ? ` with "${showName}"` : ''}! Hit play ▶️`);
}, '🔴 You are LIVE!'));

$('#goOff').addEventListener('click', () => boothCall(async () => {
  await set(ref(db, 'onAir'), { live: false, djName: '', showName: '', nowPlaying: '', ts: serverTimestamp() });
  await systemMsg('⏹️ The DJ has gone off air. Thanks for listening! 💜');
}, '⏹ Off air'));

$('#npBtn').addEventListener('click', () => boothCall(
  () => set(ref(db, 'onAir/nowPlaying'), clean($('#npInput').value, 120)), '🎵 Now playing updated'));

$('#annBtn').addEventListener('click', async () => {
  const text = clean($('#annInput').value, 300);
  if (!text) return;
  const ok = await boothCall(() => push(ref(db, 'messages'), {
    type: 'announce', uid, djName: myDjName.slice(0, 30), text, ts: serverTimestamp(),
  }), '📢 Announced');
  if (ok) $('#annInput').value = '';
});

$('#stSave').addEventListener('click', () => boothCall(() => {
  const streamUrl = clean($('#stUrl').value, 300);
  if (streamUrl && !/^https?:\/\/\S+$/i.test(streamUrl)) throw new Error('Stream URL must start with https://');
  return set(ref(db, 'station'), { name: clean($('#stName').value, 40) || 'Friends Radio', streamUrl });
}, '📡 Station saved'));

$('#clearDed').addEventListener('click', () => boothCall(() => {
  const upd = {};
  dedications.filter((d) => d.status === 'played' || d.status === 'skipped').forEach((d) => { upd[`dedications/${d.id}`] = null; });
  return Object.keys(upd).length ? update(ref(db), upd) : Promise.resolve();
}, '🧹 Cleared'));

$('#clearChat').addEventListener('click', () => {
  if (!confirm('Delete ALL chat messages for everyone? This cannot be undone.')) return;
  boothCall(() => update(ref(db), { messages: null, reactions: null }), '🧹 Chat cleared');
});

function renderQueue() {
  const box = $('#queue');
  if (!box || !role) return;
  box.textContent = '';
  const q = dedications.filter((d) => d.status === 'pending' || d.status === 'playing');
  if (!q.length) { box.append(el('div', 'muted small', 'No dedications waiting.')); return; }
  q.forEach((d) => {
    const item = el('div', 'q-item');
    const title = el('div');
    title.append(el('b', '', `${d.song}${d.artist ? ' — ' + d.artist : ''}`), ' ', el('span', 'status ' + d.status, STATUS_TEXT[d.status]));
    item.append(title, el('div', '', `${d.avatar || ''} ${d.from} ➜ ${shortTo(d.to)}`));
    if (d.message) item.append(el('div', 'ded-msg', `“${d.message}”`));
    const row = el('div', 'row');
    const mk = (label, status, cls = 'btn') => {
      const b = el('button', cls, label);
      b.type = 'button';
      b.onclick = () => setDedicationStatus(d, status);
      return b;
    };
    if (d.status === 'pending') row.append(mk('▶ Playing now', 'playing', 'btn primary'));
    row.append(mk('✓ Done', 'played'), mk('✕ Skip', 'skipped'));
    item.append(row);
    box.append(item);
  });
}
function setDedicationStatus(d, status) {
  return boothCall(async () => {
    const upd = { [`dedications/${d.id}/status`]: status };
    if (status === 'playing') {
      dedications.filter((x) => x.status === 'playing' && x.id !== d.id).forEach((x) => { upd[`dedications/${x.id}/status`] = 'played'; });
      upd['onAir/nowPlaying'] = (d.artist ? `${d.song} - ${d.artist}` : d.song).slice(0, 120);
    }
    await update(ref(db), upd);
    if (status === 'playing') await systemMsg(`🎶 Now playing "${d.song}", dedicated by ${d.from} to ${d.to} 💖`);
  });
}

// ---------- owner: manage DJs ----------
let secondaryAuth = null;
function getSecondaryAuth() {
  // A second Firebase instance creates DJ accounts without logging the owner out
  if (!secondaryAuth) {
    const app2 = initializeApp(firebaseConfig, 'dj-creator');
    secondaryAuth = initializeAuth(app2, { persistence: inMemoryPersistence });
  }
  return secondaryAuth;
}
function renderDjList() {
  const box = $('#djList');
  if (!box) return;
  box.textContent = '';
  const list = Object.entries(djs);
  if (!list.length) box.append(el('div', 'muted small', 'No DJs yet. Add your RJs/DJs below.'));
  list.forEach(([djUid, d]) => {
    const row = el('div', 'dj-item');
    const rm = el('button', 'link', 'remove');
    rm.type = 'button';
    rm.onclick = () => {
      if (!confirm(`Remove DJ ${d.name}? They will no longer be able to control the radio.`)) return;
      boothCall(() => remove(ref(db, `djs/${djUid}`)), `Removed ${d.name}`);
    };
    row.append(el('span', '', `🎧 ${d.name}`), rm);
    box.append(row);
  });
}
$('#addDj').addEventListener('click', () => busy(async () => {
  const name = clean($('#newDjName').value, 30);
  const pass = $('#newDjPin').value;
  if (!name) { $('#boothErr').textContent = 'DJ name required'; return; }
  if (pass.length < 6) { $('#boothErr').textContent = 'Password must be at least 6 characters'; return; }
  const ok = await boothCall(async () => {
    const a2 = getSecondaryAuth();
    const email = djEmail(name);
    let cred;
    try { cred = await createUserWithEmailAndPassword(a2, email, pass); }
    catch (err) {
      if (err.code === 'auth/email-already-in-use') cred = await signInWithEmailAndPassword(a2, email, pass);
      else throw err;
    }
    const djUid = cred.user.uid;
    await signOut(a2);
    await set(ref(db, `djs/${djUid}`), { name, login: email });
  }, `✅ DJ ${name} added`);
  if (ok) { $('#newDjName').value = ''; $('#newDjPin').value = ''; }
}));

// =====================================================================
// ACCOUNTS (guest → Google / email), CREDITS, GIFTING, JAZZCASH REQUESTS
// =====================================================================
let myRequests = [];
let buyReqs = [];          // admin only
let lastPendingCount = null;

function selectAvatar(a) {
  chosenAvatar = a;
  $$('#avatarGrid button').forEach((x) => x.classList.toggle('sel', x.textContent === a));
}

function attachUserListeners() {
  userUnsubs.splice(0).forEach((off) => off());
  myBalance = 0; myLog = []; myRequests = [];
  renderAccount();
  if (!isMember() || !db) return;
  const myUid = uid;
  let prev = null;
  const w = (r, cb) => userUnsubs.push(onValue(r, cb, (e) => console.warn('user listener', e)));
  w(ref(db, `wallets/${myUid}`), (s) => {
    const bal = (s.val() && s.val().balance) || 0;
    if (prev !== null && bal > prev && settings.creditsEnabled) toast(`🎁 You received ${bal - prev} credits!`);
    prev = bal; myBalance = bal; renderAccount();
  });
  w(query(ref(db, 'creditLog'), orderByChild('uid'), equalTo(myUid)), (s) => {
    myLog = [];
    s.forEach((c) => { myLog.push(c.val()); });
    myLog.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    renderAccount();
  });
  w(query(ref(db, 'buyRequests'), orderByChild('uid'), equalTo(myUid)), (s) => {
    myRequests = [];
    s.forEach((c) => { myRequests.push({ id: c.key, ...c.val() }); });
    myRequests.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    renderAccount();
  });
  // Signed-in members skip the guest screen: join straight away with their saved profile.
  if (!me) {
    get(ref(db, `users/${myUid}`)).then((s) => {
      if (me) return;
      const p = s.val();
      if (p && p.nick) {
        selectAvatar(p.avatar || chosenAvatar);
        const err = joinWith({ name: p.name || p.nick, nick: p.nick, avatar: p.avatar || chosenAvatar }, true);
        if (err) { $('#jName').value = p.name || ''; $('#jNick').value = p.nick; $('#joinErr').textContent = err; showJoin(2); }
        return;
      }
      if (isDjAccount()) return;
      // New member: suggest their Google name, and they pick a nickname once.
      if (!$('#jName').value && currentUser.displayName) $('#jName').value = currentUser.displayName.slice(0, 30);
      $('#joinMember').textContent = `✓ Signed in as ${currentUser.email || 'member'}. Pick your nickname once, and next time you'll go straight in.`;
      $('#joinMember').hidden = false;
      showJoin(2);
    }).catch(() => { if (!me) showJoin(2); });
  }
}

function saveMemberProfile() {
  if (!isMember() || isDjAccount() || !me || !db) return;
  const provider = (currentUser.providerData[0] && currentUser.providerData[0].providerId) || 'password';
  set(ref(db, `users/${uid}`), {
    nick: me.nick, name: me.name, avatar: me.avatar,
    email: (currentUser.email || '').slice(0, 100), provider: provider.slice(0, 20), ts: serverTimestamp(),
  }).catch((e) => console.warn('profile', e));
}

async function afterLink(user) {
  await user.getIdToken(true);                 // refresh so the database sees the new sign-in
  await new Promise((r) => setTimeout(r, 600));
  currentUser = auth.currentUser;
  updateRole(true);
  attachUserListeners();
  saveMemberProfile();
  toast('✅ Signed in! Your nickname is saved to your account.');
  tryClaimOwner();
}

const fmtDate = (ts) => (typeof ts === 'number' ? new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

function renderAccount() {
  const member = isMember();
  $('#openAccount').textContent = member ? `👤 ${me ? me.nick : 'Account'}` : '👤 Sign in';
  $('#accGuest').hidden = member;
  $('#accMember').hidden = !member;
  const pill = $('#creditPill');
  pill.hidden = !member;
  pill.textContent = `🪙 ${myBalance}`;
  if (!member) return;
  $('#accWho').textContent = isDjAccount() ? `${myDjName} (DJ account)` : (currentUser.email || (me && me.nick) || 'Member');
  $('#accChip').textContent = role === 'admin' ? '👑 OWNER' : role === 'dj' ? '🎧 DJ' : '✓ MEMBER';
  $('#balance').textContent = myBalance;

  const hist = $('#history');
  hist.textContent = '';
  if (!myLog.length) hist.append(el('div', 'muted small', 'No credit activity yet.'));
  myLog.slice(0, 30).forEach((l) => {
    const row = el('div', 'log-row');
    const left = el('div');
    left.append(el('div', '', l.reason || (l.type === 'purchase' ? 'Purchase' : 'Gift')), el('div', 'muted small', fmtDate(l.ts)));
    row.append(left, el('span', 'amt ' + (l.amount >= 0 ? 'plus' : 'minus'), `${l.amount >= 0 ? '+' : ''}${l.amount}`));
    hist.append(row);
  });

  // JazzCash buy box
  const buyOn = !!(settings.creditsEnabled && settings.buyEnabled && settings.jcNumber);
  $('#buyBox').hidden = !buyOn || isDjAccount();
  if (buyOn) {
    $('#jcNumber').textContent = settings.jcNumber;
    $('#jcName').textContent = settings.jcName ? `(${settings.jcName})` : '';
    $('#jcRate').textContent = `Rs 100 = ${settings.jcRate || 100} credits`;
    updateEstimate();
    const box = $('#myRequests');
    box.textContent = '';
    if (!myRequests.length) box.append(el('div', 'muted small', 'No requests yet.'));
    myRequests.forEach((r) => {
      const item = el('div', 'req');
      const top = el('div', 'row');
      top.style.justifyContent = 'space-between';
      top.append(el('b', '', `Rs ${r.amountRs} → ${r.credits} 🪙`), el('span', 'status ' + r.status, r.status));
      item.append(top, el('div', 'muted small', `TID ${r.tid} · ${fmtDate(r.ts)}`));
      if (r.note) item.append(el('div', 'small', `Admin: ${r.note}`));
      box.append(item);
    });
  }
}

// ---------- account drawer ----------
$('#openAccount').addEventListener('click', () => { $('#account').hidden = false; renderAccount(); });
$('#creditPill').addEventListener('click', () => { $('#account').hidden = false; renderAccount(); });
$('#closeAccount').addEventListener('click', () => { $('#account').hidden = true; });
$('#account').addEventListener('click', (e) => { if (e.target.id === 'account') $('#account').hidden = true; });

$('#googleBtn').addEventListener('click', () => busy(async () => {
  if (!auth) return;
  $('#accErr').textContent = '';
  const provider = new GoogleAuthProvider();
  try {
    if (currentUser && currentUser.isAnonymous) {
      try {
        const r = await linkWithPopup(currentUser, provider);   // keeps the same chat identity
        await afterLink(r.user);
        return;
      } catch (e) {
        if (e.code !== 'auth/credential-already-in-use') throw e;
        const cred = GoogleAuthProvider.credentialFromError(e); // already has an account: switch to it
        await leavePresence();
        await signInWithCredential(auth, cred);
        toast('✅ Welcome back!');
        return;
      }
    }
    await leavePresence();
    await signInWithPopup(auth, provider);
    toast('✅ Signed in');
  } catch (e) {
    $('#accErr').textContent = friendlyError(e);
    goOnline();
  }
}));

$('#emailForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const mode = (e.submitter && e.submitter.dataset.mode) || 'signin';
  busy(async () => {
    if (!auth) return;
    const email = $('#accEmail').value.trim();
    const pass = $('#accPass').value;
    $('#accErr').textContent = '';
    try {
      if (mode === 'create') {
        if (currentUser && currentUser.isAnonymous) {
          const r = await linkWithCredential(currentUser, EmailAuthProvider.credential(email, pass));
          await afterLink(r.user);
        } else {
          await leavePresence();
          await createUserWithEmailAndPassword(auth, email, pass);
          toast('✅ Account created');
        }
      } else {
        await leavePresence();
        await signInWithEmailAndPassword(auth, email, pass);
        toast('✅ Welcome back!');
      }
      $('#accPass').value = '';
    } catch (err) {
      $('#accErr').textContent = /email-already-in-use|credential-already-in-use/.test(err.code || '')
        ? 'That email already has an account. Tap "Sign in" instead.' : friendlyError(err);
      goOnline();
    }
  });
});

$('#signOutBtn').addEventListener('click', () => busy(async () => {
  await leavePresence();
  try { await signOut(auth); } catch { /* ignore */ }
  store.set('fr-signed-in', false);
  location.reload();
}));

// ---------- buying credits (manual JazzCash: pay, upload screenshot, admin approves) ----------
function updateEstimate() {
  const rs = Math.floor(+$('#buyAmount').value || 0);
  const credits = Math.floor(rs * (settings.jcRate || 100) / 100);
  $('#buyEstimate').textContent = rs > 0 ? `You will get ${credits} credits after approval` : '';
  return credits;
}
$('#buyAmount').addEventListener('input', updateEstimate);

function compressImage(file, maxSize, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image')); };
    img.src = url;
  });
}
let shotData = null;
$('#buyShot').addEventListener('change', async (e) => {
  shotData = null;
  $('#buyPreview').hidden = true;
  const f = e.target.files[0];
  if (!f) return;
  try {
    shotData = await compressImage(f, 1000, 0.7);
    if (shotData.length > 380000) shotData = await compressImage(f, 700, 0.5);
    if (shotData.length > 380000) throw new Error('Screenshot is too large. Try cropping it');
    $('#buyPreview').src = shotData;
    $('#buyPreview').hidden = false;
    $('#buyErr').textContent = '';
  } catch (err) {
    shotData = null;
    $('#buyErr').textContent = err.message;
  }
});

$('#buyForm').addEventListener('submit', (e) => {
  e.preventDefault();
  busy(async () => {
    const err = $('#buyErr');
    if (!me) { err.textContent = 'Join the chat first (name + nickname)'; return; }
    const amountRs = Math.floor(+$('#buyAmount').value || 0);
    const tid = clean($('#buyTid').value, 40);
    const sender = clean($('#buySender').value, 30);
    const credits = updateEstimate();
    if (amountRs < 1 || !tid || !sender) { err.textContent = 'Please fill every field'; return; }
    if (!shotData) { err.textContent = 'Please add the payment screenshot'; return; }
    if (myRequests.filter((r) => r.status === 'pending').length >= 3) { err.textContent = 'You already have 3 requests waiting. Please wait for the admin'; return; }
    try {
      const id = push(ref(db, 'buyRequests')).key;
      await update(ref(db), {
        [`buyShots/${id}`]: { uid, data: shotData },
        [`buyRequests/${id}`]: {
          uid, nick: me.nick, email: (currentUser.email || '').slice(0, 100), amountRs, credits, tid, sender,
          status: 'pending', ts: serverTimestamp(),
        },
      });
      e.target.reset();
      shotData = null;
      $('#buyPreview').hidden = true;
      $('#buyEstimate').textContent = '';
      err.textContent = '';
      toast('💳 Sent! The admin will check your payment and add your credits.');
    } catch (x) {
      err.textContent = friendlyError(x);
    }
  });
});

// ---------- owner: credits admin ----------
function attachAdminListeners() {
  adminUnsubs.splice(0).forEach((off) => off());
  allUsers = {}; allWallets = {}; adminLog = []; buyReqs = []; lastPendingCount = null;
  if (role !== 'admin' || !db) { renderCreditsAdmin(); return; }
  const w = (r, cb) => adminUnsubs.push(onValue(r, cb, (e) => console.warn('admin listener', e)));
  w(ref(db, 'users'), (s) => { allUsers = s.val() || {}; renderCreditsAdmin(); });
  w(ref(db, 'wallets'), (s) => { allWallets = s.val() || {}; renderCreditsAdmin(); });
  w(query(ref(db, 'creditLog'), orderByChild('ts'), limitToLast(25)), (s) => {
    adminLog = [];
    s.forEach((c) => { adminLog.push(c.val()); });
    adminLog.reverse();
    renderCreditsAdmin();
  });
  w(query(ref(db, 'buyRequests'), orderByChild('ts'), limitToLast(100)), (s) => {
    buyReqs = [];
    s.forEach((c) => { buyReqs.push({ id: c.key, ...c.val() }); });
    buyReqs.reverse();
    const pending = buyReqs.filter((r) => r.status === 'pending').length;
    if (lastPendingCount !== null && pending > lastPendingCount) toast('💳 New credit purchase request in the DJ Booth');
    lastPendingCount = pending;
    renderCreditsAdmin();
  });
}

function recipientLabel(id) {
  if (djs[id]) return `🎧 ${djs[id].name}`;
  const u = allUsers[id];
  return u ? `${u.avatar || ''} ${u.nick}${u.email ? ' · ' + u.email : ''}` : id.slice(0, 8);
}

function renderCreditsAdmin() {
  if (role !== 'admin') return;
  const on = !!settings.creditsEnabled;
  $('#creditsToggle').checked = on;
  $('#creditsChip').textContent = on ? 'VISIBLE' : 'HIDDEN';
  $('#creditsChip').classList.toggle('on', on);
  $('#creditsState').textContent = on
    ? 'Everyone can now see their credits.'
    : 'Credits are hidden from everyone except you. You can still gift credits, and they will appear when you switch this on.';
  const buyOn = !!settings.buyEnabled;
  $('#buyToggle').checked = buyOn;
  $('#buyChip').textContent = buyOn && on ? 'VISIBLE' : 'HIDDEN';
  $('#buyChip').classList.toggle('on', buyOn && on);
  if (document.activeElement !== $('#jcNumberIn')) $('#jcNumberIn').value = settings.jcNumber || '';
  if (document.activeElement !== $('#jcNameIn')) $('#jcNameIn').value = settings.jcName || '';
  if (document.activeElement !== $('#jcRateIn')) $('#jcRateIn').value = settings.jcRate || '';

  // recipients: DJs + signed-in members
  const sel = $('#giftTo');
  const keep = sel.value;
  sel.textContent = '';
  const ids = [...new Set([...Object.keys(djs), ...Object.keys(allUsers)])];
  if (!ids.length) {
    const o = el('option', '', 'No DJs or signed-in members yet');
    o.value = '';
    sel.append(o);
  }
  ids.sort((a, b) => recipientLabel(a).localeCompare(recipientLabel(b))).forEach((id) => {
    const bal = (allWallets[id] && allWallets[id].balance) || 0;
    const o = el('option', '', `${recipientLabel(id)}  (🪙 ${bal})`);
    o.value = id;
    sel.append(o);
  });
  if (keep && ids.includes(keep)) sel.value = keep;

  const log = $('#giftLog');
  log.textContent = '';
  if (!adminLog.length) log.append(el('div', 'muted small', 'Nothing yet.'));
  adminLog.forEach((l) => {
    const row = el('div', 'log-row');
    const left = el('div');
    left.append(el('div', '', `${recipientLabel(l.uid)}: ${l.reason || l.type}`), el('div', 'muted small', fmtDate(l.ts)));
    row.append(left, el('span', 'amt ' + (l.amount >= 0 ? 'plus' : 'minus'), `${l.amount >= 0 ? '+' : ''}${l.amount}`));
    log.append(row);
  });

  renderBuyAdmin();
}

function renderBuyAdmin() {
  const box = $('#buyAdmin');
  box.textContent = '';
  if (!buyReqs.length) { box.append(el('div', 'muted small', 'No purchase requests yet.')); return; }
  const tidCount = {};
  buyReqs.forEach((r) => { const k = String(r.tid).toLowerCase(); tidCount[k] = (tidCount[k] || 0) + 1; });
  const ordered = [...buyReqs.filter((r) => r.status === 'pending'), ...buyReqs.filter((r) => r.status !== 'pending').slice(0, 15)];
  ordered.forEach((r) => {
    const item = el('div', 'req');
    const top = el('div', 'row');
    top.style.justifyContent = 'space-between';
    top.append(el('b', '', `${r.nick}: Rs ${r.amountRs}`), el('span', 'status ' + r.status, r.status));
    item.append(top);
    item.append(el('div', 'small', `TID: ${r.tid} · From: ${r.sender}`));
    item.append(el('div', 'muted small', `${r.email || ''} · ${fmtDate(r.ts)}`));
    if (tidCount[String(r.tid).toLowerCase()] > 1) item.append(el('div', 'warn', '⚠️ This TID was used in another request too. Check carefully!'));
    const view = el('button', 'link', '📷 View screenshot');
    view.type = 'button';
    view.onclick = async () => {
      try {
        const s = await get(ref(db, `buyShots/${r.id}`));
        const d = s.val();
        if (!d || !d.data) { toast('Screenshot not found'); return; }
        $('#imgModalImg').src = d.data;
        $('#imgModal').hidden = false;
      } catch (e) { toast(friendlyError(e)); }
    };
    item.append(view);
    if (r.status === 'pending') {
      const row = el('div', 'row');
      const amt = el('input');
      amt.type = 'number'; amt.min = '1'; amt.value = r.credits; amt.title = 'Credits to give';
      const ok = el('button', 'btn primary', '✓ Approve');
      ok.type = 'button';
      ok.onclick = () => busy(async () => {
        const credits = Math.floor(+amt.value || 0);
        if (credits < 1) { toast('Enter how many credits to give'); return; }
        if (!confirm(`Did you receive Rs ${r.amountRs} in JazzCash (TID ${r.tid})?\n\nApprove and give ${credits} credits to ${r.nick}?`)) return;
        ok.disabled = true;
        await boothCall(async () => {
          await changeCredits(r.uid, credits, `JazzCash purchase Rs ${r.amountRs} (TID ${r.tid})`.slice(0, 100), 'purchase');
          await update(ref(db, `buyRequests/${r.id}`), { status: 'approved', credits, decidedTs: serverTimestamp() });
        }, `✅ ${credits} credits sent to ${r.nick}`);
      });
      const no = el('button', 'btn', '✕ Reject');
      no.type = 'button';
      no.onclick = () => {
        const note = prompt('Reason for rejecting (the buyer will see this):', 'Payment not received');
        if (note === null) return;
        boothCall(() => update(ref(db, `buyRequests/${r.id}`), {
          status: 'rejected', note: clean(note, 120), decidedTs: serverTimestamp(),
        }), 'Request rejected');
      };
      row.append(el('span', 'small', 'Credits:'), amt, ok, no);
      item.append(row);
    }
    box.append(item);
  });
}
$('#imgModalClose').addEventListener('click', () => { $('#imgModal').hidden = true; });
$('#imgModal').addEventListener('click', (e) => { if (e.target.id === 'imgModal') $('#imgModal').hidden = true; });

async function changeCredits(targetUid, amount, reason, type) {
  const res = await runTransaction(ref(db, `wallets/${targetUid}`), (cur) => {
    const bal = ((cur && cur.balance) || 0) + amount;
    if (bal < 0) return undefined; // abort: would go below zero
    return { balance: bal, updated: Date.now() };
  });
  if (!res.committed) throw new Error('They do not have that many credits to remove');
  await push(ref(db, 'creditLog'), {
    uid: targetUid, amount, reason: reason || (amount >= 0 ? 'Gift from admin' : 'Removed by admin'),
    type, by: myDjName.slice(0, 30), ts: serverTimestamp(),
  });
}

$('#creditsToggle').addEventListener('change', (e) => {
  const on = e.target.checked;
  if (on && !confirm('Show credits to EVERYONE now?')) { e.target.checked = false; return; }
  boothCall(() => set(ref(db, 'settings/creditsEnabled'), on), on ? '🪙 Credits are now visible' : 'Credits hidden');
});
$('#buyToggle').addEventListener('change', (e) => {
  const on = e.target.checked;
  if (on && !settings.jcNumber) { toast('Save your JazzCash number first'); e.target.checked = false; return; }
  boothCall(() => set(ref(db, 'settings/buyEnabled'), on), on ? '💳 Buying is on' : 'Buying hidden');
});
$('#jcSave').addEventListener('click', () => boothCall(() => {
  const rate = Math.floor(+$('#jcRateIn').value || 100);
  return update(ref(db, 'settings'), {
    jcNumber: clean($('#jcNumberIn').value, 20), jcName: clean($('#jcNameIn').value, 40), jcRate: Math.min(100000, Math.max(1, rate)),
  });
}, '💳 JazzCash details saved'));

async function giftOrTake(sign) {
  const target = $('#giftTo').value;
  const amount = Math.floor(+$('#giftAmount').value || 0);
  const reason = clean($('#giftReason').value, 100);
  if (!target) { $('#boothErr').textContent = 'Pick who to gift'; return; }
  if (amount < 1) { $('#boothErr').textContent = 'Enter an amount'; return; }
  const ok = await boothCall(() => changeCredits(target, sign * amount, reason, sign > 0 ? 'gift' : 'remove'),
    sign > 0 ? `🎁 Gifted ${amount} credits` : `Removed ${amount} credits`);
  if (ok) {
    if (sign > 0 && $('#giftAnnounce').checked && settings.creditsEnabled) {
      const who = djs[target] ? `DJ ${djs[target].name}` : ((allUsers[target] && allUsers[target].nick) || 'a member');
      systemMsg(`🎁 ${myDjName} gifted ${amount} credits to ${who}!${reason ? ' ' + reason : ''}`.slice(0, 500)).catch(() => {});
    }
    $('#giftAmount').value = '';
    $('#giftReason').value = '';
  }
}
$('#giftBtn').addEventListener('click', () => busy(() => giftOrTake(1)));
$('#takeBtn').addEventListener('click', () => busy(() => giftOrTake(-1)));


// ================= KEEP PEOPLE COMING BACK =================
// Live reactions on the dedication that is on air: everyone sees the counts and the floating emojis.
var SPOT_EMOJIS = ['💖', '🔥', '😭', '👏', '🕺'];
var lastSpotTap = 0;
const spotKey = (d) => 'ded_' + d.id;
function renderSpotReacts() {
  const box = $('#spotReacts'); if (!box) return;
  const d = spotDed;
  if (!d) { box.textContent = ''; $('#spotWho').textContent = ''; return; }
  const all = reactions[spotKey(d)] || {};
  box.textContent = '';
  const people = new Set();
  SPOT_EMOJIS.forEach((e) => {
    const who = all[e] || {};
    const n = Object.keys(who).length;
    Object.values(who).forEach((x) => people.add(x));
    const b = el('button', 'sr-btn' + (uid && who[uid] ? ' me' : ''));
    b.type = 'button';
    b.append(el('span', 'sr-e', e), el('span', 'sr-n', n ? String(n) : ''));
    const prev = +(box.dataset['n' + SPOT_EMOJIS.indexOf(e)] || 0);
    if (n > prev && box.dataset.ready) { b.classList.add('bump'); }
    b.onclick = () => spotReact(e, b);
    box.append(b);
  });
  SPOT_EMOJIS.forEach((e, i) => { box.dataset['n' + i] = Object.keys(all[e] || {}).length; });
  box.dataset.ready = d.id;
  const names = [...people];
  $('#spotWho').textContent = names.length
    ? `❤️ ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''} reacted — tap to join in!`
    : 'Be the first to react 👇';
}
function spotReact(emoji, btn) {
  if (!me || !uid) { toast('Join first, then react 💖'); return; }
  const d = spotDed; if (!d) return;
  if (Date.now() - lastSpotTap < 250) return;
  lastSpotTap = Date.now();
  floatEmoji(emoji);                                        // instant for me
  btn.classList.remove('tap'); void btn.offsetWidth; btn.classList.add('tap');
  set(ref(db, `vibes/${uid}`), { emoji, ts: Date.now() }).catch(() => {});     // floats for everyone
  const mine = reactions[spotKey(d)] && reactions[spotKey(d)][emoji] && reactions[spotKey(d)][emoji][uid];
  if (!mine) set(ref(db, `reactions/${spotKey(d)}/${emoji}/${uid}`), me.nick).catch(() => {});   // counted once per person
}

// "This one is for YOU" - when a dedication names me (or everyone)
function forMe(d) {
  if (!me || !d || (uid && d.uid === uid)) return false;
  const mine = [me.nick, me.name].filter(Boolean).map((x) => x.toLowerCase());
  return splitNames(d.to).some((n) => n.toLowerCase() === 'everyone' || mine.includes(n.toLowerCase()));
}
var seenForMe = new Set();
var forMeReady = false;
function checkForMe() {
  if (!me) return;
  dedications.forEach((d) => {
    if (seenForMe.has(d.id)) return;
    seenForMe.add(d.id);
    if (!forMeReady || d.status !== 'pending' || !forMe(d)) return;
    toast(`💌 ${d.from} dedicated “${d.song}” to you! Stay tuned — it plays soon 🎧`);
    for (let i = 0; i < 10; i++) setTimeout(() => floatEmoji(['💌', '💖', '🎁'][i % 3]), i * 140);
    if (document.hidden) { unread += 1; applyTitle('💌 '); }
  });
  forMeReady = true;
}

// Daily listening streak (kept on this phone / computer)
function bumpStreak() {
  const day = (t) => { const x = new Date(t); return `${x.getFullYear()}-${x.getMonth() + 1}-${x.getDate()}`; };
  const today = day(Date.now()), yesterday = day(Date.now() - 86400000);
  const s = store.get('fr-streak') || { last: '', n: 0, best: 0 };
  if (s.last !== today) {
    s.n = s.last === yesterday ? s.n + 1 : 1;
    s.best = Math.max(s.best || 0, s.n);
    const was = s.last;
    s.last = today;
    store.set('fr-streak', s);
    if (was && s.n > 1) setTimeout(() => toast(`🔥 Day ${s.n} streak! Welcome back, ${me ? me.nick : 'friend'} 💜`), 1200);
  }
  const p = $('#streakPill');
  p.hidden = false;
  p.textContent = `🔥 ${s.n}`;
  p.title = `${s.n}-day streak (best ${s.best}). Come back tomorrow to keep it going!`;
}

// Unread count in the browser tab while you are on another tab
var baseTitle = document.title, unread = 0;
var pageOpenedAt = Date.now();
function applyTitle(prefix = '') {
  document.title = unread ? `(${unread}) ${prefix}${baseTitle}` : baseTitle;
}
function countUnread(m) {
  if (!document.hidden || (m.ts || 0) < pageOpenedAt || (uid && m.uid === uid)) return;
  if (m.type === 'chat' || m.type === 'announce' || m.type === 'dedication') { unread += 1; applyTitle(); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { unread = 0; applyTitle(); } });


// ================= GRAB THE MIC (phone -> DJ console -> on air) =================
// The singer's phone sends its mic straight to the DJ Console over WebRTC; Firebase only carries the handshake.
var RTC_CFG = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'] }] };
var micLiveNow = null, micQueue = {}, micPc = null, micStream = null, micOffs = [], micMeterT = null, micWasMuted = false, micSessionTs = 0;
var micRec = null, micChunks = [], micTake = null;   // the singer's own recording of their 30 seconds
function attachMicListeners() {
  if (!db) return;
  watch(ref(db, 'mic/live'), (s) => { micLiveNow = s.val(); onMicLive(); });
  watch(ref(db, '.info/serverTimeOffset'), (s) => { serverSkew = +s.val() || 0; });
  watch(ref(db, 'mic/queue'), (s) => { micQueue = s.val() || {}; renderMic(); });
}
const iAmLive = () => !!(micLiveNow && uid && micLiveNow.uid === uid);
// the owner and DJs can talk from their phone: no queue, no 30-second limit
const isStaffUid = (id) => !!(id && ((admins && admins[id] === true) || (djs && djs[id])));
const micIsDj = () => !!(micLiveNow && isStaffUid(micLiveNow.uid));
function renderMic() {
  const btn = $('#grabMic');
  const waiting = !!(uid && micQueue[uid]);
  btn.classList.toggle('waiting', waiting && !iAmLive());
  btn.classList.toggle('live', iAmLive());
  btn.textContent = iAmLive() ? '🔴 You are LIVE — tap to see' : waiting ? '⏳ Waiting for the DJ… (tap to see)' : role ? '🎙️ DJ mic — talk live from this phone' : '🎤 Grab the mic — 30 sec live on air!';
  $('#djPhoneMic').textContent = iAmLive() ? '⏹ Stop talking (give the mic back)' : '🎙️ Go live on the mic from this phone';
  $('#mbLabel').textContent = micIsDj() ? 'DJ ON THE MIC' : 'LIVE ON THE MIC';
  $('#micOnAir').hidden = !micLiveNow;
  if (micLiveNow) {
    $('#micOnAirName').textContent = `${micLiveNow.avatar || ''} ${micLiveNow.nick}${iAmLive() ? ' (you!)' : ''}`;
    $('#micOnAirNote').textContent = micLiveNow.note ? `“${micLiveNow.note}”` : '';
  }
  tickMic();
  const done = !!micTake && !waiting && !iAmLive();
  $('#micDone').hidden = !done;
  $('#micAsk').hidden = waiting || iAmLive() || done;
  $('#micWait').hidden = !waiting || iAmLive();
  $('#micLiveBox').hidden = !iAmLive();
  if (waiting) {
    const line = Object.entries(micQueue).sort((x, y) => (x[1].ts || 0) - (y[1].ts || 0)).map(([k]) => k);
    const pos = line.indexOf(uid) + 1;
    $('#micPos').textContent = pos > 1 ? `You are #${pos} in line` : "You're next!";
  }
}
// Ends my live mic session and tells the DJ console why
function endLive(why) {
  if (!uid || !db) return;
  set(ref(db, `mic/rtc/${uid}/state`), ('ending: ' + why).slice(0, 200)).catch(() => {})
    .finally(() => { if (iAmLive()) remove(ref(db, 'mic/live')).catch(() => {}); });
}
var micPrimed = null;      // the mic stream the DJ's tap opened, reused so the phone doesn't reopen the mic
async function djTakeMic() {
  if (!uid || !role) return;
  if (iAmLive()) { endLive('DJ tapped stop'); stopMic('🎙️ Mic off'); return; }
  try {
    micPrimed = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });   // needs this tap
  } catch { toast('Please allow the microphone for this site 🎙️'); return; }
  const nick = String(myDjName || (me && me.nick) || 'DJ').slice(0, 20);
  try { await set(ref(db, 'mic/live'), { uid, nick, avatar: '🎧', note: '', ts: Date.now() }); }
  catch (e) { toast(friendlyError(e)); }
}
$('#djPhoneMic').addEventListener('click', () => busy(djTakeMic));
$('#grabMic').addEventListener('click', () => {
  if (!me || !uid) { toast('Join first, then grab the mic 🎤'); return; }
  if (role && !iAmLive()) { busy(djTakeMic); return; }
  $('#micErr').textContent = '';
  renderMic();
  openModal('#micModal');
});
$('#micAskBtn').addEventListener('click', () => busy(async () => {
  $('#micErr').textContent = '';
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.RTCPeerConnection) {
    $('#micErr').textContent = 'This browser cannot send your mic. Try Chrome or Safari.'; return;
  }
  try {     // ask for the mic now, so it is ready when the DJ says go
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
  } catch (e) {
    $('#micErr').textContent = 'Please allow the microphone for this site, then try again 🎤'; return;
  }
  try {
    await set(ref(db, `mic/queue/${uid}`), { nick: me.nick, avatar: me.avatar || '', note: clean($('#micNote').value, 80), ts: serverTimestamp() });
    toast('🙋 The DJ has your request. Keep this page open!');
  } catch (e) { $('#micErr').textContent = friendlyError(e); }
}));
$('#micCancel').addEventListener('click', () => { remove(ref(db, `mic/queue/${uid}`)).catch(() => {}); });
$('#micEnd').addEventListener('click', () => {
  if (iAmLive()) endLive('End button');
  stopMic('Thanks for going live! 🎉');
});
$('#micMute').addEventListener('click', () => {
  if (!micStream) return;
  const t = micStream.getAudioTracks()[0]; if (!t) return;
  t.enabled = !t.enabled;
  $('#micMute').textContent = t.enabled ? '🔇 Mute me' : '🎙️ Unmute me';
});
function onMicLive() {
  renderMic();
  if (iAmLive()) {
    const ts = micLiveNow.ts || 1;
    if (!micPc || micSessionTs !== ts) startMic(ts);
  } else if (micPc || micStream) {
    stopMic('🎤 The DJ took the mic back. Thanks for going live! 🎉');
  }
}
var micStarting = 0;
async function startMic(ts) {
  if (micStarting === ts) return;          // already starting this session
  micStarting = ts;
  try { await startMicNow(ts); } finally { if (micStarting === ts) micStarting = 0; }
}
async function startMicNow(ts) {
  stopMic();
  micSessionTs = ts;
  openModal('#micModal');
  renderMic();
  $('#micStatus').textContent = 'Turning on your mic…';
  micWasMuted = audio.muted;
  audio.muted = true;                 // no radio in the singer's ears: no echo, no delay confusion
  const want = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
  const primed = micPrimed && micPrimed.getAudioTracks().some((t) => t.readyState === 'live') ? micPrimed : null;
  micPrimed = null;
  try {
    micStream = primed || await navigator.mediaDevices.getUserMedia(want);
  } catch (e1) {
    try { await new Promise((r) => setTimeout(r, 800)); micStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) {
      $('#micStatus').textContent = 'Your mic is blocked. Allow the microphone and try again.';
      endLive('mic would not open: ' + (e.name || e1.name));
      return;
    }
  }
  if (!iAmLive() || micSessionTs !== ts) { stopMic(); return; }
  startMeter(micStream);
  const base = `mic/rtc/${uid}`;
  await set(ref(db, base), null).catch(() => {});
  const pc = new RTCPeerConnection(RTC_CFG);
  micPc = pc;
  micStream.getTracks().forEach((t) => pc.addTrack(t, micStream));
  const say = (m) => set(ref(db, `${base}/state`), String(m).slice(0, 200)).catch(() => {});   // shows up in the DJ console's log
  const myTypes = {};
  pc.onicecandidate = (e) => {
    if (e.candidate) { myTypes[e.candidate.type] = (myTypes[e.candidate.type] || 0) + 1; push(ref(db, `${base}/caller`), e.candidate.toJSON()).catch(() => {}); }
    else say('candidates ' + JSON.stringify(myTypes));
  };
  pc.oniceconnectionstatechange = () => say('ice ' + pc.iceConnectionState);
  say('mic on, track ' + (micStream.getAudioTracks()[0] || {}).readyState);
  pc.onconnectionstatechange = () => {
    const st = pc.connectionState;
    say('connection ' + st);
    if (st === 'connected') { $('#micStatus').textContent = '✅ Connected. Everyone can hear you. Go! 🎶'; toast('🔴 You are ON AIR!'); startTake(); }
    else if (st === 'failed') { $('#micStatus').textContent = '⚠️ Could not reach the DJ. Try Wi-Fi and ask again.'; endLive('connection failed'); }
    else if (st === 'disconnected') $('#micStatus').textContent = 'Connection is shaky… hold on';
  };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await set(ref(db, `${base}/offer`), { type: offer.type, sdp: offer.sdp, ts: Date.now() });
  $('#micStatus').textContent = 'Connecting to the DJ…';
  const pending = [];
  micOffs.push(onValue(ref(db, `${base}/answer`), async (s) => {
    const ans = s.val();
    if (!ans || micPc !== pc || pc.currentRemoteDescription) return;
    try {
      say('answer received');
      await pc.setRemoteDescription(ans);
      while (pending.length) await pc.addIceCandidate(pending.shift()).catch(() => {});
    } catch (e) { console.warn('answer', e); }
  }));
  micOffs.push(onChildAdded(ref(db, `${base}/callee`), (s) => {
    const cand = s.val(); if (!cand || micPc !== pc) return;
    if (pc.currentRemoteDescription) pc.addIceCandidate(cand).catch(() => {});
    else pending.push(cand);
  }));
}
function startMeter(stream) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser(); an.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    clearInterval(micMeterT);
    micMeterT = setInterval(() => {
      if (!micStream) { clearInterval(micMeterT); ctx.close().catch(() => {}); return; }
      an.getByteTimeDomainData(buf);
      let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      $('#micLevel').style.width = Math.min(100, peak / 128 * 160) + '%';
    }, 80);
  } catch { /* no meter */ }
}
function stopMic(msg) {
  if (micPrimed && !iAmLive()) { micPrimed.getTracks().forEach((t) => t.stop()); micPrimed = null; }
  const recording = !!(micRec && micRec.state !== 'inactive');
  if (recording) { try { micRec.stop(); } catch { /* ignore */ } }
  micOffs.splice(0).forEach((off) => { try { off(); } catch { /* ignore */ } });
  if (micPc) { try { micPc.close(); } catch { /* ignore */ } micPc = null; }
  const had = !!micStream;
  if (micStream) { micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
  clearInterval(micMeterT); $('#micLevel').style.width = '0';
  $('#micMute').textContent = '🔇 Mute me';
  if (had) {
    audio.muted = micWasMuted;
    if (uid && db) { remove(ref(db, `mic/rtc/${uid}`)).catch(() => {}); remove(ref(db, `mic/queue/${uid}`)).catch(() => {}); }
    if (msg) { toast(msg); if (!recording) $('#micModal').hidden = true; else openModal('#micModal'); }
  }
  renderMic();
}
window.addEventListener('pagehide', (e) => { if (iAmLive() && !e.persisted) endLive('page closed'); });

// 30-second countdown (the DJ console starts it when the voice connects, and takes the mic back at 0)
var micTickT = null, serverSkew = 0;
const serverNow = () => Date.now() + serverSkew;     // Firebase time: phones and laptops with wrong clocks still agree
function tickMic() {
  clearInterval(micTickT);
  if (!micLiveNow) return;
  const draw = () => {
    if (!micLiveNow) { clearInterval(micTickT); return; }
    const ends = micLiveNow.ends;
    const dj = micIsDj();
    $('#micOnAirBar').parentElement.hidden = dj;
    $('#micCount').hidden = dj;
    if (dj) { $('#micOnAirTime').textContent = '🎧 Talking live'; return; }
    if (!ends) { $('#micOnAirTime').textContent = 'getting ready…'; $('#micOnAirBar').style.width = '100%'; $('#micCount').textContent = '30'; return; }
    const left = Math.max(0, Math.ceil((ends - serverNow()) / 1000));
    $('#micOnAirBar').style.width = Math.min(100, left / 30 * 100) + '%';
    $('#micOnAirTime').textContent = left ? `⏱️ ${left} sec left` : "⏱️ Time's up! 👏";
    $('#micCount').textContent = left;
    $('#micCount').classList.toggle('low', left <= 5);
    if (!left && iAmLive() && serverNow() - ends > 6000) endLive('time is up');   // backup if the console is slow
  };
  draw();
  micTickT = setInterval(draw, 250);
}

// ---------- the singer keeps a recording of their 30 seconds ----------
function takeType() {
  const types = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];   // AAC plays everywhere; else Opus
  return (window.MediaRecorder && types.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t))) || '';
}
function startTake() {
  if (!micStream || !window.MediaRecorder || (micRec && micRec.state !== 'inactive') || micIsDj()) return;
  try {
    const type = takeType();
    micRec = new MediaRecorder(micStream, type ? { mimeType: type, audioBitsPerSecond: 128000 } : undefined);
  } catch { micRec = null; return; }
  micChunks = [];
  micRec.ondataavailable = (e) => { if (e.data && e.data.size) micChunks.push(e.data); };
  micRec.onstop = () => {
    const type = (micRec && micRec.mimeType) || takeType() || 'audio/webm';
    if (!micChunks.length) return;
    if (micTake) URL.revokeObjectURL(micTake.url);
    const blob = new Blob(micChunks, { type });
    const ext = /mp4|aac/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : 'webm';
    const day = new Date().toISOString().slice(0, 10);
    const who = ((me && me.nick) || 'me').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'me';
    micTake = { blob, url: URL.createObjectURL(blob), name: `friends-radio-${who}-${day}.${ext}`, type };
    $('#micTake').src = micTake.url;
    renderMic();
    openModal('#micModal');
  };
  micRec.start(1000);
  setTimeout(() => { if (micRec && micRec.state === 'recording') try { micRec.stop(); } catch { /* ignore */ } }, 40000);   // never longer than the slot
}
$('#micSave').addEventListener('click', () => {
  if (!micTake) return;
  const link = el('a');
  link.href = micTake.url; link.download = micTake.name;
  document.body.append(link); link.click(); link.remove();
  toast('💾 Saved! Check your Downloads');
});
$('#micShare').addEventListener('click', async () => {
  if (!micTake) return;
  const station = (state.station && state.station.name) || 'Friends Radio';
  const text = `🎤 I just sang live on ${station}! Listen 🎶 Join us: ${location.origin}`;
  try {
    const file = new File([micTake.blob], micTake.name, { type: micTake.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], text, title: station }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  $('#micSave').click();
  openWa(text);
  toast('💾 Saved your recording. Attach it in WhatsApp 📎');
});
$('#micDoneClose').addEventListener('click', () => { $('#micModal').hidden = true; $('#micTake').pause(); });
$('#micAgain').addEventListener('click', () => { $('#micTake').pause(); micTake = null; $('#micErr').textContent = ''; renderMic(); });
