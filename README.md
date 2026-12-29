# Clip That

A private Discord bot for one friends' server. Run `/clip` or tap **Clip it**, and the last 30 seconds of voice chat become a meme video, with captions if you turn on transcription.

Only people who use `/optin` are ever buffered. Audio stays in memory until someone makes a clip.

## Status

| Milestone | Built | Still to check |
| --- | --- | --- |
| 1. Voice capture | Yes | A real call: two people talking over each other for 10 minutes, 10 of 10 clips clear and in sync |
| 2. Transcript | Yes | Compare providers on your own recordings; 8 of 10 clips good enough to post |
| 3. Meme video | Yes | Under 30 seconds from command to clip, and plays on a phone |
| 4. Version 1 | Yes | Deploy to the VM and use it for a full evening |
| 5. Extras (`/topclips`, soundboard, "clip that") | No | |

Do the Milestone 1 check first. Discord doesn't document voice receive, so it decides whether the rest matters.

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

Slash commands are registered each time the bot starts.

`.env.example` starts in `CLIP_MODE=audio`, which needs no other keys: `/clip` posts the raw mix so you can judge voice capture by itself. When that works:

1. Set `CLIP_MODE=video`. This needs no other keys, and nothing leaves your server.
2. For captions, add a speech-to-text key (Deepgram, Groq or OpenAI). Clip audio is then sent to that provider.
3. To choose a provider, compare them on the last 24 hours of clips: `npm run compare-stt data/clips/*/mix.wav`

## How it picks

There is no language model. `src/clip/pickMoment.ts` uses simple rules:

- **Moment:** the liveliest 5-10 seconds. People talking over each other scores higher, recent moments get a small boost, and it starts and ends in pauses where it can.
- **Title:** the loudest sentence as a quote, favouring exclamations, or the names of who's talking if there is no transcript.
- **Style:** random, unless you pass `style:`.

## Commands

| Command | What it does |
| --- | --- |
| `/join`, `/leave` | Bot enters or leaves your voice channel. It also leaves 30 seconds after everyone has gone |
| `/optin`, `/optout` | Turns buffering of your voice on or off. `/optout` erases your buffer at once |
| `/clip` | Takes the last 30 seconds and picks the liveliest 5-10 |
| `/clip seconds:15` | Uses exactly the last 15 seconds (5-60) |
| `/clip style:` / `user:` | Forces a style, or uses one person's audio |
| **Clip it** | Same as plain `/clip` |
| **Remix** | Swaps the video for the next style, for up to 24 hours |
| **Delete** | Anyone heard in the clip, or whoever made it, can remove the message, audio and record |

## Deploy

On a VM with Docker (2 vCPU / 4 GB is plenty):

```bash
git clone https://github.com/itsraghul/clip-that.git && cd clip-that
cp .env.example .env   # fill it in
docker compose up -d --build
```

It restarts by itself after a crash or reboot. Logs: `docker compose logs -f`.

## Development

```bash
npm test            # unit tests, plus real renders through ffmpeg
npm run typecheck
npm run demo        # macOS: renders all three styles from synthetic voices into ./demo
```

```
src/
  commands/   slash commands and buttons
  voice/      connection, capture, per-speaker ring buffer
  clip/       createClip, align and mix, transcribe, pickMoment
  render/     frame loop, ffmpeg, sound effects, styles/
  store/      SQLite, saved audio, cleanup job
```

- Every trigger goes through `ClipService.createClip()`. Commands call its two halves, `freeze()` and `finish()`, so the audio is copied before the bot replies.
- To add a style, add its ID in `src/types.ts` and a file in `src/render/styles/`. TypeScript points out anything you missed.
- Package versions are pinned because a Discord change can break voice receive. Repeat the Milestone 1 check before upgrading `@discordjs/voice`.
- All sound effects are generated in `src/render/sfx.ts`, so there is nothing to license.
