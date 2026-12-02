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
   - **Anonymous** (lets guests chat without making an account)
   - **Email/Password** (for you, your DJs, and members)
   - **Google** (members can sign in with one tap. Pick your email as the support email → Save)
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
5. **Needed for Google sign-in:** in Firebase → **Authentication → Settings → Authorized domains → Add domain**, add `friends-radio.vercel.app` (your exact Vercel domain, without `https://`).
6. From now on, every `git push` updates the site automatically.

## Step 4: Become the owner and add DJs

The owner is fixed by email in the database rules. Nobody else can become the owner.

1. In `database.rules.json`, replace `OWNER_EMAIL_HERE` with your Google email, and paste the rules into Firebase (Step 1.4).
   (This public repo keeps the placeholder, so your email isn't published. Keep your filled-in copy private.)
2. Open your Vercel link → join → **👤 Sign in** → **Continue with Google** with that email. You become the owner automatically, and **🎧 DJ Booth** shows all the owner controls.
3. In the booth → **Manage DJs / RJs** → add each DJ with a **name + password (6+ characters)**. Send them their name and password privately. They log in to the DJ Booth with them.

---

## Accounts, credits & JazzCash (hidden until you switch them on)

**Accounts**
- **Guests:** anyone can chat with just a name + nickname.
- **Members:** tap **👤 Sign in** → **Continue with Google** or **email + password**. A guest who signs in keeps the same nickname, and gets a ✓ next to their name.
- Phone-number sign-in shows as "coming soon". Firebase charges per SMS for it, so it's left off for now.

**Credits** (owner only: DJ Booth → 🪙 Credits)
- **Show credits to everyone** is **off** by default. While it's off, nobody but you sees anything about credits.
- **Gift credits:** pick a DJ/RJ or a signed-in member, enter an amount and a reason → 🎁 Gift. **➖ Remove** takes credits back. Every change is saved in *Recent credit activity* and in the person's own history.
- You can gift credits while they're hidden. They'll show up when you switch credits on.
- Only you (the owner) can change balances. The database rules block everyone else.

**Buying credits with your JazzCash** (owner only: DJ Booth → 💳 JazzCash purchases)
1. Enter your JazzCash number, the account name buyers will see, and the rate (credits per Rs 100) → **Save**.
2. Switch on **Show "Buy credits"**. This only works while credits are shown.
3. A member sends money to your JazzCash, then fills the form in **👤 My Account**: amount, **TID** (transaction ID), their number, and a **screenshot**.
4. You get a pop-up "New credit purchase request". In the DJ Booth: **📷 View screenshot** → check your JazzCash app received it → **✓ Approve** (you can change the credit amount) or **✕ Reject** with a reason. The buyer sees the result straight away.
5. ⚠️ If the same TID shows up in two requests, the app warns you. Someone may be reusing a screenshot.

> Always check the payment arrived in **your JazzCash app** before approving. Screenshots can be faked.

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
