# Clip That

[![Clip That: type /clip and the last 30 seconds of voice chat are posted](site/share.png)](https://clip-that.pages.dev)

**[Hear all eight voices](https://clip-that.pages.dev)**

A Discord bot for voice chat. Run `/clip` or tap **Clip it**, and the last 30 seconds of voice chat are posted as a sound clip. Add a style and everyone sounds like they swallowed a balloon.

You run your own copy, and each copy serves one Discord server. It uses no AI unless you turn on transcripts.

Only people who use `/optin` are recorded, and the bot says who that is when it joins. Set `RECORD_EVERYONE=true` to include everyone who hasn't used `/optout`. In many places everyone on a call has to agree before it's recorded, so tell people first. Audio stays in memory until someone makes a clip.

## How it works

1. **Listen.** Discord sends each person's voice separately, in 20 ms packets. Silence sends nothing.
2. **Remember.** The last 60 seconds per person stay in memory.
3. **Copy.** `/clip` copies the last 30 seconds at once, before the bot replies.
4. **Mix.** Voices are lined up by arrival time, so the pauses come back, then joined into one clean track.
5. **Change.** ffmpeg applies the voice style and makes an MP3.
6. **Post.** The MP3 appears in chat. The clean track is kept for 24 hours so the voice can be changed, then erased.

## Commands

| Command | What it does |
| --- | --- |
| `/join`, `/leave` | Bot enters or leaves your voice channel. It also leaves 30 seconds after everyone has gone |
| `/clip` | Posts the last 30 seconds |
| `/clip seconds:15` | Uses exactly the last 15 seconds (5-60) |
| `/clip style:` | Changes the voices: High pitch, Helium, Deep, Robot, Walkie-talkie, Stadium or Slow motion |
| `/clip user:` | Uses one person's audio |
| `/optout`, `/optin` | Stops or starts recording of your voice. `/optout` erases your buffer at once and is remembered |
| **Clip it** | Same as plain `/clip` |
| **Get this bot** | Opens this page, so anyone in the call can set up their own copy |
| **Change voice** | Switches the clip to the next voice, for up to 24 hours |
| **Delete** | Anyone heard in the clip, or whoever made it, can remove the message, audio and record |

## Set up Discord

1. Create an application at <https://discord.com/developers/applications>, then copy the token from its **Bot** page. No privileged intents are needed.
2. Invite it with this link, replacing `YOUR_APP_ID`. It asks for View Channel, Connect, Send Messages, Embed Links and Attach Files.

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_APP_ID&scope=bot+applications.commands&permissions=1100800
   ```

3. In Discord, turn on **Settings > Advanced > Developer Mode**, then right-click your server and choose **Copy Server ID**.

## Run it on your computer

Free, and works while your computer is awake. Needs [Node.js](https://nodejs.org) 22.12+, Git and `ffmpeg` (macOS: `brew install ffmpeg`, Debian or Ubuntu: `sudo apt install ffmpeg`, Windows: `winget install ffmpeg`). Tested on macOS and Linux.

```bash
git clone https://github.com/itsraghul/clip-that.git
cd clip-that
npm ci
cp .env.example .env
```

Open `.env`, fill in `DISCORD_TOKEN` and `GUILD_ID`, then start it:

```bash
npm run build
npm start
```

When it prints `Ready as ...`, join a voice channel in Discord and type `/join`, `/optin`, then `/clip` after someone has talked.

Slash commands are registered each time the bot starts. Before relying on it, have two people talk over each other for 10 minutes and check that 10 of 10 clips are clear and in sync: Discord doesn't document voice receive.

No other keys are needed, and audio never leaves your computer except as the clip you post. To add a transcript under each clip, set a speech-to-text key in `.env`; clip audio is then sent to that provider. `npm run compare-stt data/clips/*/mix.wav` compares providers on your last 24 hours of clips.

## Keep it online

The bot needs one always-on process that can make outgoing UDP connections, so website and serverless hosts such as Cloudflare Pages, Vercel or Supabase Functions can't run it. It peaks around 120 MB of memory. Run only one copy at a time per token.

**Fly.io** (`fly.toml` is ready; change `app` if the name is taken):

```bash
fly apps create clip-that-bot
grep -E '^[A-Z_]+=.' .env | grep -v DATA_DIR | fly secrets import --stage
fly deploy --ha=false
```

`--ha=false` matters: without it, Fly starts two copies.

**Any server with Docker:** `docker compose up -d --build` runs the bot and restarts it after a crash or reboot.

Free options, checked in December 2026. Limits change, so read the linked page first.

| Host | Free allowance | Watch out for |
| --- | --- | --- |
| [Fly.io](https://docs.fly.io/about/free-plan.md) | $5 of usage a month, once you add a card | No spending cap. Over $5, the whole month is billed |
| [Oracle Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) | 2 Arm CPUs and 12 GB of memory | Harder to set up. Idle servers can be reclaimed |
| [Google Cloud](https://docs.cloud.google.com/free/docs/free-cloud-features) | One `e2-micro` server in three US regions | A public IP address may cost about $3.65 a month |

## Development

```bash
npm run dev         # restarts when the code changes
npm test
npm run typecheck
npm run demo        # macOS: makes a sample of every voice for the landing page
```

```
site/         landing page, plain HTML with no build step
src/
  commands/   slash commands and buttons
  voice/      connection, capture, per-speaker ring buffer
  clip/       createClip, align and mix, voices, encode, transcribe
  store/      SQLite, saved audio, cleanup job
```

- Every trigger goes through `ClipService.createClip()`. Commands call its two halves, `freeze()` and `finish()`, so the audio is copied before the bot replies.
- Cloudflare Pages deploys `site/` on every push to `main` (no build command, output directory `site`).
- To add a voice, add it to `src/clip/voices.ts` as an ffmpeg audio filter.
- Package versions are pinned because a Discord change can break voice receive. Repeat the call test before upgrading `@discordjs/voice`.
- The meme video version was removed; it is in Git history at commit `c357522`.
- `npm audit` reports problems in `tar`. It's used only while installing, by `@discordjs/opus` to unpack its own prebuilt file, and has no fixed release yet. The running bot never uses it.

## Licence

[MIT](LICENSE). Made by [Raghul](https://itsraghul.in). Not affiliated with Discord.
