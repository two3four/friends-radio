/* FRIENDS RADIO - static client on Firebase (Realtime Database + Auth). Free on Vercel + Firebase Spark plan. */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, initializeAuth, inMemoryPersistence, onAuthStateChanged, signInAnonymously,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase, ref, push, set, update, remove, onValue, onChildAdded, onChildRemoved,
  query, orderByChild, limitToLast, onDisconnect, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
import { firebaseConfig } from './firebase-config.js';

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
  const profile = { name: clean($('#jName').value, 30), nick: clean($('#jNick').value, 20), avatar: chosenAvatar };
  if (!profile.name || !profile.nick) { $('#joinErr').textContent = 'Please enter your name and a nickname'; return; }
  if (!uid) { $('#joinErr').textContent = 'Still connecting… try again in a second'; return; }
  const taken = Object.entries(presence).some(([k, p]) => k !== uid && p.nick && p.nick.toLowerCase() === profile.nick.toLowerCase());
  if (taken) { $('#joinErr').textContent = `"${profile.nick}" is already in the room. Pick another nickname`; return; }
  me = profile;
  store.set('fr-profile', profile);
  updateRole();
  goOnline();
  $('#joinScreen').hidden = true;
  $('#chatInput').focus();
  rerenderMessages();
});

// ================= FIREBASE START =================
function showSetup(msg) {
  const b = $('#setupBanner');
  b.textContent = msg;
  b.hidden = false;
}

if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.databaseURL) {
  showSetup('⚙️ Almost ready! The owner still needs to connect Firebase. Paste your Firebase config into firebase-config.js (see README).');
  $('#joinBtn').disabled = true;
  renderRadio();
} else {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getDatabase(app);
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      try { await signInAnonymously(auth); } catch (e) { showSetup('⚙️ ' + friendlyError(e)); }
      return;
    }
    uid = user.uid;
    if (!listening) attachListeners();
    updateRole(true);
    if (me) goOnline();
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
  listening = true;
  vibeSeen = null;
  watch(ref(db, '.info/serverTimeOffset'), (s) => { serverOffset = s.val() || 0; });
  watch(ref(db, '.info/connected'), (s) => {
    if (s.val()) { if (me) goOnline(); }
    else if (me) toast('Connection lost… reconnecting 🔄');
  });
  watch(ref(db, 'station'), (s) => { state.station = s.val() || {}; renderRadio(); });
  watch(ref(db, 'onAir'), (s) => { state.onAir = s.val() || {}; renderRadio(); });
  watch(ref(db, 'presence'), (s) => { presence = s.val() || {}; renderOnline(); });
  watch(ref(db, 'typing'), (s) => { typingData = s.val() || {}; renderTyping(); setTimeout(renderTyping, 4200); });
  watch(query(ref(db, 'dedications'), orderByChild('ts'), limitToLast(100)), (s) => {
    dedications = [];
    s.forEach((c) => { dedications.push({ id: c.key, ...c.val() }); });
    renderDedications();
  });
  watch(ref(db, 'reactions'), (s) => { reactions = s.val() || {}; refreshAllReactions(); });
  watch(ref(db, 'djs'), (s) => { djs = s.val() || {}; updateRole(); renderDjList(); });
  watch(ref(db, 'admins'), (s) => { admins = s.val(); updateRole(); });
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
  set(p, { nick: me.nick, name: me.name, avatar: me.avatar, dj: !!role, ts: serverTimestamp() })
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
    role = newRole;
    document.body.classList.toggle('is-dj', !!role);
    if (me) goOnline();
  }
  renderBooth();
}

// ================= RADIO =================
const audio = new Audio();
audio.preload = 'none';
audio.volume = 0.8;
let playing = false;

function renderRadio() {
  const oa = state.onAir || {};
  const st = state.station || {};
  $('#stationName').textContent = (st.name || 'Friends Radio').toUpperCase();
  document.title = `${oa.live ? '🔴 ' : ''}${st.name || 'FRIENDS RADIO'}`;
  const badge = $('#onAirBadge');
  badge.className = 'badge ' + (oa.live ? 'live' : 'off');
  badge.textContent = oa.live ? '● ON AIR' : 'OFF AIR';
  $('#djName').textContent = oa.live ? `🎧 DJ ${oa.djName}` : 'No DJ live right now';
  $('#showName').textContent = oa.showName || '';
  $('#nowPlaying').textContent = oa.nowPlaying || '—';
  $('#playBtn').disabled = !st.streamUrl;
  if (!st.streamUrl) $('#playerHint').textContent = 'Radio stream not set up yet (owner: add it in DJ Booth → Station Settings).';
  else if (!playing) $('#playerHint').textContent = oa.live ? 'Tap ▶ to tune in!' : 'Tap ▶ to listen (it may be quiet until a DJ goes live).';
  renderBooth();
}
function stopAudio() {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  playing = false;
  $('#playBtn').textContent = '▶';
  $('#eq').classList.remove('on');
}
$('#playBtn').addEventListener('click', async () => {
  if (playing) { stopAudio(); renderRadio(); return; }
  const url = state.station.streamUrl;
  if (!url) return;
  audio.src = url + (url.includes('?') ? '&' : '?') + 't=' + Date.now();
  $('#playerHint').textContent = 'Connecting to the stream…';
  try {
    await audio.play();
    playing = true;
    $('#playBtn').textContent = '❚❚';
    $('#eq').classList.add('on');
    $('#playerHint').textContent = '🎶 You are listening live';
  } catch {
    stopAudio();
    $('#playerHint').textContent = 'Could not play the stream. The DJ may not be broadcasting yet.';
  }
});
audio.addEventListener('error', () => {
  if (playing) { stopAudio(); $('#playerHint').textContent = 'Stream dropped. Tap ▶ to try again.'; }
});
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

function buildMessage(m) {
  const root = el('div', 'msg ' + m.type);
  root.dataset.id = m.id;

  if (m.type === 'system') {
    root.textContent = m.text;
  } else if (m.type === 'announce') {
    root.append(el('div', 'ann-h', `📢 ANNOUNCEMENT · DJ ${m.djName}`), el('div', '', m.text));
  } else if (m.type === 'dedication') {
    root.append(
      el('div', 'ded-h', '💌 SONG DEDICATION'),
      el('div', 'ded-song', `🎵 ${m.song}${m.artist ? ' — ' + m.artist : ''}`),
      el('div', '', `${m.avatar || ''} ${m.nick} ➜ ${m.to}`)
    );
    if (m.message) root.append(el('div', 'ded-msg', `“${m.message}”`));
  } else {
    if (uid && m.uid === uid) root.classList.add('mine');
    const body = el('div', 'msg-body');
    const meta = el('div', 'meta');
    meta.append(el('span', 'nick', m.nick));
    if (m.dj) meta.append(el('span', 'djtag', '🎧 DJ'));
    meta.append(el('span', 'rname', m.name), el('span', 'time', fmtTime(m.ts)));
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
function addMessage(m) {
  const stick = nearBottom();
  messagesById.set(m.id, m);
  $('#messages').append(buildMessage(m));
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
  messagesById.forEach((m) => box.append(buildMessage(m)));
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
      type: 'chat', uid, nick: me.nick, name: me.name, avatar: me.avatar, dj: !!role, text, ts: serverTimestamp(),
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
  b.onclick = () => insertAtCursor(q);
  $('#quickEmojis').append(b);
});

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
  const list = Object.values(presence).filter((u) => u && u.nick);
  $('#listenerCount').textContent = `👥 ${list.length} online`;
  const box = $('#onlineList');
  box.textContent = '';
  if (!list.length) { box.append(el('div', 'empty', 'Nobody here yet')); return; }
  list.sort((a, b) => (!!b.dj - !!a.dj) || a.nick.localeCompare(b.nick)).forEach((u) => {
    const row = el('div', 'user-row');
    const info = el('div');
    const top = el('div');
    top.append(el('b', '', u.nick));
    if (u.dj) { top.append(' '); top.append(el('span', 'djtag', '🎧 DJ')); }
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
  if (!d.song || !d.to) { $('#dedErr').textContent = 'Song and "dedicate to" are required'; return; }
  if (Date.now() - lastDed < 15000) { $('#dedErr').textContent = 'One dedication every 15 seconds please 💌'; return; }
  try {
    const dRef = push(ref(db, 'dedications'));
    await set(dRef, { uid, from: me.nick, avatar: me.avatar, ...d, status: 'pending', ts: serverTimestamp() });
    await push(ref(db, 'messages'), {
      type: 'dedication', uid, nick: me.nick, avatar: me.avatar, ...d, dedicationId: dRef.key, ts: serverTimestamp(),
    });
    lastDed = Date.now();
    $('#dedErr').textContent = '';
    e.target.reset();
    toast('💌 Dedication sent to the DJ!');
  } catch (err) {
    $('#dedErr').textContent = friendlyError(err);
  }
});

const STATUS_TEXT = { pending: 'in queue', playing: 'on air now', played: 'played', skipped: 'skipped' };
function renderDedications() {
  const box = $('#dedList');
  box.textContent = '';
  const list = [...dedications].reverse();
  if (!list.length) box.append(el('div', 'empty', 'No dedications yet. Be the first to dedicate a song 💌'));
  list.forEach((d) => {
    const c = el('div', 'ded-card');
    const head = el('div', 'row');
    head.style.justifyContent = 'space-between';
    head.append(el('span', 'song', `🎵 ${d.song}`), el('span', 'status ' + d.status, STATUS_TEXT[d.status] || d.status));
    c.append(head);
    if (d.artist) c.append(el('div', 'muted', d.artist));
    c.append(el('div', '', `${d.avatar || ''} ${d.from} ➜ ${d.to}`));
    if (d.message) c.append(el('div', 'ded-msg', `“${d.message}”`));
    box.append(c);
  });
  renderQueue();
}

$$('.side .tab').forEach((t) => t.addEventListener('click', () => {
  $$('.side .tab').forEach((x) => x.classList.toggle('active', x === t));
  $$('.side .tab-body').forEach((b) => { b.hidden = b.id !== t.dataset.tab; });
}));

// ================= DJ BOOTH =================
$('#openBooth').addEventListener('click', () => { $('#booth').hidden = false; renderBooth(); });
$('#closeBooth').addEventListener('click', () => { $('#booth').hidden = true; });
$('#booth').addEventListener('click', (e) => { if (e.target.id === 'booth') $('#booth').hidden = true; });

function renderBooth() {
  const loggedIn = !!role;
  $('#boothLogin').hidden = loggedIn;
  $('#boothControls').hidden = !loggedIn;
  $('#adminOnly').hidden = role !== 'admin';
  $('#ownerSetup').hidden = !(db && admins === null);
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

$('#ownerSetup').addEventListener('submit', (e) => {
  e.preventDefault();
  busy(async () => {
    const email = $('#ownEmail').value.trim();
    const pass = $('#ownPass').value;
    $('#loginErr').textContent = '';
    await leavePresence();
    try {
      let cred;
      try { cred = await createUserWithEmailAndPassword(auth, email, pass); }
      catch (err) {
        if (err.code === 'auth/email-already-in-use') cred = await signInWithEmailAndPassword(auth, email, pass);
        else throw err;
      }
      await set(ref(db, `admins/${cred.user.uid}`), true);
      $('#ownPass').value = '';
      toast('👑 You are the owner now!');
    } catch (err) {
      $('#loginErr').textContent = friendlyError(err);
      goOnline();
    }
  });
});

$('#logoutBtn').addEventListener('click', () => busy(async () => {
  await leavePresence();
  try { await signOut(auth); } catch { /* ignore */ }
  // onAuthStateChanged signs back in anonymously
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
    item.append(title, el('div', '', `${d.avatar || ''} ${d.from} ➜ ${d.to}`));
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
