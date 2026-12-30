import {
  entersState,
  joinVoiceChannel,
  VoiceConnectionStatus,
  type VoiceConnection,
} from "@discordjs/voice";
import type { Guild, VoiceBasedChannel } from "discord.js";
import { UserError } from "../types.js";
import { VoiceCapture } from "./capture.js";

const EMPTY_GRACE_MS = 30_000;

type Session = {
  connection: VoiceConnection;
  capture: VoiceCapture;
  /** People who have been told about recording since the bot joined. */
  informed: Set<string>;
  emptyTimer?: NodeJS.Timeout;
};

/** Tracks the bot's voice connection in each server. */
export class VoiceManager {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly isOptedIn: (guildId: string, userId: string) => boolean) {}

  async join(channel: VoiceBasedChannel): Promise<void> {
    const guildId = channel.guild.id;
    if (this.channelId(guildId) === channel.id) return;
    this.leave(guildId);

    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: false, // a deafened bot receives no audio
      selfMute: true,
    });
    const capture = new VoiceCapture(connection.receiver, (userId) => this.isOptedIn(guildId, userId));
    // The reply to /join tells everyone who is already here.
    const session: Session = { connection, capture, informed: new Set(people(channel.guild, channel.id)) };
    this.sessions.set(guildId, session);

    connection.on("error", (error) => console.error("[voice] connection error:", error.message));
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        // Moving channels or a voice server change reconnects on its own within a few seconds.
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        this.end(guildId, session);
      }
    });
    connection.on(VoiceConnectionStatus.Destroyed, () => this.end(guildId, session));

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch {
      this.end(guildId, session);
      throw new UserError("I couldn't connect to that voice channel. Check my Connect permission and try again.");
    }
  }

  /** Returns false if the bot wasn't in a voice channel. */
  leave(guildId: string): boolean {
    const session = this.sessions.get(guildId);
    if (!session) return false;
    this.end(guildId, session);
    return true;
  }

  leaveAll(): void {
    for (const guildId of [...this.sessions.keys()]) this.leave(guildId);
  }

  channelId(guildId: string): string | null {
    return this.sessions.get(guildId)?.connection.joinConfig.channelId ?? null;
  }

  capture(guildId: string): VoiceCapture | undefined {
    return this.sessions.get(guildId)?.capture;
  }

  /** Leave once the last person has been gone for 30 seconds. Call on every voice state change. */
  checkEmpty(guild: Guild): void {
    const session = this.sessions.get(guild.id);
    if (!session) return;
    const channelId = session.connection.joinConfig.channelId;
    if (channelId && people(guild, channelId).length > 0) {
      clearTimeout(session.emptyTimer);
      session.emptyTimer = undefined;
    } else {
      session.emptyTimer ??= setTimeout(() => this.end(guild.id, session), EMPTY_GRACE_MS);
    }
  }

  /** People in the bot's channel who haven't been told about recording yet. Each is returned once. */
  takeUninformed(guild: Guild): string[] {
    const session = this.sessions.get(guild.id);
    const channelId = session?.connection.joinConfig.channelId;
    if (!session || !channelId) return [];
    const newcomers = people(guild, channelId).filter((userId) => !session.informed.has(userId));
    for (const userId of newcomers) session.informed.add(userId);
    return newcomers;
  }

  private end(guildId: string, session: Session): void {
    clearTimeout(session.emptyTimer);
    session.capture.stop();
    if (this.sessions.get(guildId) === session) this.sessions.delete(guildId);
    if (session.connection.state.status !== VoiceConnectionStatus.Destroyed) session.connection.destroy();
  }
}

function people(guild: Guild, channelId: string): string[] {
  return guild.voiceStates.cache
    .filter((s) => s.channelId === channelId && s.id !== guild.client.user.id && !s.member?.user.bot)
    .map((s) => s.id);
}
