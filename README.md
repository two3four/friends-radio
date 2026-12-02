# 📻 FRIENDS RADIO

Live chat + internet radio for your friends. **100% free:** hosted on **Vercel**, with live chat on **Google Firebase** (free Spark plan, no credit card).

- **Chat:** name + nickname + emoji avatar, a full emoji picker (every emoji, search, skin tones), quick emojis, big emoji-only messages, reactions, a typing indicator, and floating "vibes" ❤️🔥🎉
- **Radio:** player with an ON AIR badge, DJ name, show name, and Now Playing
- **Song dedications:** anyone can dedicate a song to anyone. The DJ gets a queue: *Playing now → Done / Skip*
- **🎧 DJ Booth:** only **you (the owner)** and the **DJs/RJs you add** can go live, set Now Playing, post announcements, delete messages, and work the dedication queue

Everything below is free. Total setup time is about 20 minutes.

---

## Step 1: Create the free Firebase project (chat database)

1. Go to https://console.firebase.google.com and sign in with a Google account.
2. **Create a project** → name it `friends-radio` → you can turn Google Analytics **off** → Create.
3. Left menu **Build → Realtime Database → Create Database** → pick the location nearest you → **Start in locked mode** → Enable.
4. Open the **Rules** tab, delete everything there, paste the whole content of [`database.rules.json`](database.rules.json), and click **Publish**.
5. Left menu **Build → Authentication → Get started → Sign-in method**, then turn on:
   - **Anonymous** (lets listeners chat without making an account)
   - **Email/Password** (for you and your DJs)
6. Click ⚙️ **Project settings** → scroll to **Your apps** → click the **`</>`** (Web) icon → name it `friends-radio` → **Register app**.
7. Copy the `firebaseConfig = { ... }` block it shows and paste it into [`public/firebase-config.js`](public/firebase-config.js), replacing `null`.
   Make sure it has a `databaseURL` line. If it doesn't, copy the URL from the top of the Realtime Database page.

> The Firebase config is safe to publish. The rules you pasted in step 4 decide who can do what.

## Step 2: Put the code on GitHub

1. Create a free account at https://github.com if you don't have one.
2. Click **+ → New repository** → name `friends-radio` → **Public** or **Private** → **don't** add a README → Create.
3. Push this folder (Claude can do this for you once you share the repo link):
   ```powershell
   git remote add origin https://github.com/YOUR-USERNAME/friends-radio.git
   ```
   ```powershell
   git push -u origin main
   ```
   The first time, a GitHub sign-in window pops up.

## Step 3: Publish on Vercel (free)

1. Go to https://vercel.com → **Sign up with GitHub** (Hobby plan = free).
2. **Add New → Project** → **Import** your `friends-radio` repo.
3. Framework preset: **Other**. Leave everything else as it is → **Deploy**.
4. You get a link like `https://friends-radio.vercel.app`. That's your app! 🎉
5. From now on, every `git push` updates the site automatically.

## Step 4: Become the owner and add DJs

1. Open your Vercel link → join → click **🎧 DJ Booth**.
2. Under **👑 First-time setup**, enter your email and a password → **Create owner account**.
   ⚠️ The first person to do this becomes the owner, so do it right away, before you share the link.
3. In the booth → **Manage DJs / RJs** → add each DJ with a **name + password (6+ characters)**. Send them their name and password privately. They log in to the DJ Booth with them.
4. Next time, you (the owner) log in to the booth with **your email + password**.

---

## Step 5: The radio (stream + your laptop)

```
 Your laptop (mic + songs)          Free stream host               Your friends
 ┌──────────────────────┐   audio  ┌────────────────┐   audio   ┌──────────────────┐
 │ Mixxx  (or BUTT)     │ ───────► │ Zeno.FM         │ ────────► │ FRIENDS RADIO     │
 │ songs + your voice   │          │ (free)          │           │ ▶ player in app   │
 └──────────────────────┘          └────────────────┘           └──────────────────┘
```

### A. Free stream host: Zeno.FM
1. Sign up at https://zeno.fm → **Create a station** (free).
2. Copy the **stream URL** (it starts with `https://stream.zeno.fm/...`) → paste it into **DJ Booth → 📡 Station Settings → Stream URL** → Save.
3. In Zeno's **broadcast settings**, note the **host, port, mount, and password**. DJs need these in their software.

### B. Free broadcasting software on the DJ's laptop

| Software | What it's for | Price |
|---|---|---|
| **Mixxx** (recommended): https://mixxx.org | Full DJ setup: decks, playlists, crossfader, mic with *talkover* (music lowers when you talk), built-in broadcasting | Free |
| **BUTT**: https://danielnoethen.de/butt | Very simple: sends your mic (and Stereo Mix) to the stream | Free |
| **VB-Audio Virtual Cable** / **VoiceMeeter** | Only for BUTT: mixes music from Spotify/YouTube/VLC with your mic | Free |

Use any **USB headset or USB mic**. Headphones stop echo.

### C. Go live with Mixxx
1. **Preferences → Sound Hardware:** Output = your headphones/speakers. **Input → Microphone 1** = your mic.
2. **Preferences → Mixer / Microphone:** turn on **Talkover ducking (Auto)**.
3. **Preferences → Live Broadcasting** → new connection: **Icecast 2**. Copy host / port / mount / login / password from Zeno. Format MP3, 128 kbps.
4. Load songs on the decks. Press **TALK** on the mic to speak.
5. **Options → Enable Live Broadcasting** (the 📡 icon turns green).
6. In the app's **🎧 DJ Booth**: type a show name → **Go LIVE** → update **Now Playing** as you go.
7. Dedication came in? Play the song → click **▶ Playing now** (this shouts it out in chat) → **✓ Done**.

---

## Free plan limits (good to know)
- **Firebase Spark (free):** up to **100 people connected at the same time**, 1 GB of stored data, and 10 GB of downloads a month. That's plenty for a friends group.
- **Vercel Hobby (free):** for personal, non-commercial use.
- **Zeno.FM (free):** shows ads in some regions. Listener numbers are generous.
- **Music licensing:** streaming commercial songs publicly can need a licence. For a small private friends group this is usually low-risk, but check your local rules.

## Preview on your own laptop
```powershell
node serve.js
```
Then open http://localhost:3000. Firebase must be configured (Step 1) for the chat to work.

## Files
- `public/index.html`, `public/style.css`, `public/app.js`: the app
- `public/firebase-config.js`: **your Firebase config goes here**
- `public/vendor/`: emoji picker (all emojis) bundled locally
- `database.rules.json`: security rules to paste into Firebase
- `vercel.json`: tells Vercel to serve the `public` folder
- `serve.js`: tiny local preview server
