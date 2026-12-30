# Clip That

A private Discord bot for one friends' server. Run `/clip` or tap **Clip it**, and the last 30 seconds of voice chat are posted as a sound clip. Add a style and everyone sounds like a minion.

Everyone in the call is recorded unless they use `/optout`, and the bot says so when it joins. Set `RECORD_EVERYONE=false` to record only people who use `/optin`. Audio stays in memory until someone makes a clip.

## Commands

| Command | What it does |
| --- | --- |
| `/join`, `/leave` | Bot enters or leaves your voice channel. It also leaves 30 seconds after everyone has gone |
| `/clip` | Posts the last 30 seconds |
| `/clip seconds:15` | Uses exactly the last 15 seconds (5-60) |
| `/clip style:` | Changes the voices: High pitch, Minion, Deep, Robot, Walkie-talkie, Stadium or Slow motion |
| `/clip user:` | Uses one person's audio |
| `/optout`, `/optin` | Stops or restarts recording of your voice. `/optout` erases your buffer at once and is remembered |
| **Clip it** | Same as plain `/clip` |
| **Change voice** | Switches the clip to the next voice, for up to 24 hours |
| **Delete** | Anyone heard in the clip, or whoever made it, can remove the message, audio and record |

## Set up Discord

1. Create an application at <https://discord.com/developers/applications>, then copy the token from its **Bot** page. No privileged intents are needed.
2. Invite it with this link, replacing `YOUR_APP_ID`. It asks for View Channel, Connect, Send Messages, Embed Links and Attach Files.

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_APP_ID&scope=bot+applications.commands&permissions=1100800
   ```

3. In Discord, turn on **Settings > Advanced > Developer Mode**, then right-click your server and choose **Copy Server ID**.

## Run it

Needs Node.js 22.12+ and `ffmpeg`.

```bash
npm install
cp .env.example .env   # fill in DISCORD_TOKEN and GUILD_ID
npm run dev
```

Slash commands are registered each time the bot starts. Before relying on it, have two people talk over each other for 10 minutes and check that 10 of 10 clips are clear and in sync: Discord doesn't document voice receive.

No other keys are needed, and audio never leaves your computer except as the clip you post. To add a transcript under each clip, set a speech-to-text key in `.env`; clip audio is then sent to that provider. `npm run compare-stt data/clips/*/mix.wav` compares providers on your last 24 hours of clips.

## Deploy

The bot needs one always-on process that can make outgoing UDP connections, so serverless hosts such as Supabase Functions or Vercel don't work. It peaks around 120 MB of memory. Run only one copy at a time per token.

**Fly.io** (`fly.toml` is ready; change `app` if the name is taken):

```bash
fly apps create clip-that-bot
grep -E '^[A-Z_]+=.' .env | grep -v DATA_DIR | fly secrets import --stage
fly deploy --ha=false
```

`--ha=false` matters: without it, Fly starts two copies.

**Any server with Docker:** `docker compose up -d --build` runs the bot and restarts it after a crash or reboot.

## Development

```bash
npm test
npm run typecheck
npm run demo        # macOS: makes a sample of every voice for the landing page
```

```
src/
  commands/   slash commands and buttons
  voice/      connection, capture, per-speaker ring buffer
  clip/       createClip, align and mix, voices, encode, transcribe
  store/      SQLite, saved audio, cleanup job
```

- Every trigger goes through `ClipService.createClip()`. Commands call its two halves, `freeze()` and `finish()`, so the audio is copied before the bot replies.
- To add a voice, add it to `src/clip/voices.ts` as an ffmpeg audio filter.
- Package versions are pinned because a Discord change can break voice receive. Repeat the call test before upgrading `@discordjs/voice`.
- The meme video version was removed; it is in Git history at commit `c357522`.
