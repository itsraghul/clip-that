import { EndBehaviorType, type AudioReceiveStream, type VoiceReceiver } from "@discordjs/voice";
import { SpeakerBuffer, type Burst } from "./ringBuffer.js";

/** Buffers the voices of opted-in speakers from one voice connection. Memory only. */
export class VoiceCapture {
  private readonly buffers = new Map<string, SpeakerBuffer>();
  private readonly streams = new Map<string, AudioReceiveStream>();
  private readonly pruneTimer: NodeJS.Timeout;
  private stopped = false;

  constructor(
    private readonly receiver: VoiceReceiver,
    private readonly isOptedIn: (userId: string) => boolean,
    readonly now: () => number = () => performance.now(),
  ) {
    receiver.speaking.on("start", this.onSpeaking);
    // Someone who goes quiet stops pushing packets, so their old audio has to be expired here.
    this.pruneTimer = setInterval(() => this.prune(), 1_000);
    this.pruneTimer.unref();
  }

  private readonly onSpeaking = (userId: string): void => this.listenTo(userId);

  /** Start buffering someone. Does nothing unless they opted in. */
  listenTo(userId: string): void {
    if (this.stopped || this.streams.has(userId) || !this.isOptedIn(userId)) return;
    const stream = this.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.Manual } });
    this.streams.set(userId, stream);
    stream.on("data", (packet: Buffer) => {
      if (this.stopped || !this.isOptedIn(userId)) return;
      let buffer = this.buffers.get(userId);
      if (!buffer) this.buffers.set(userId, (buffer = new SpeakerBuffer()));
      buffer.push(packet, this.now());
    });
    stream.on("error", (error) => console.warn(`[voice] dropped a packet from ${userId}: ${error.message}`));
    // One undecryptable packet destroys the stream, so pick the speaker straight back up.
    stream.once("close", () => {
      if (this.streams.get(userId) === stream) this.streams.delete(userId);
      if (this.receiver.speaking.users.has(userId)) this.listenTo(userId);
    });
  }

  /** Called on opt-in. "start" has already fired if they are mid-sentence. */
  optedIn(userId: string): void {
    if (this.receiver.speaking.users.has(userId)) this.listenTo(userId);
  }

  /** Stop buffering someone and erase what was held. */
  forget(userId: string): void {
    this.buffers.delete(userId);
    this.streams.get(userId)?.destroy();
  }

  snapshot(from: number, to: number, onlyUserId?: string): { userId: string; bursts: Burst[] }[] {
    return [...this.buffers]
      .filter(([userId]) => (!onlyUserId || userId === onlyUserId) && this.isOptedIn(userId))
      .map(([userId, buffer]) => ({ userId, bursts: buffer.snapshot(from, to) }))
      .filter((s) => s.bursts.length > 0);
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.pruneTimer);
    this.receiver.speaking.off("start", this.onSpeaking);
    for (const stream of this.streams.values()) stream.destroy();
    this.streams.clear();
    this.buffers.clear();
  }

  private prune(): void {
    const now = this.now();
    for (const [userId, buffer] of this.buffers) {
      buffer.prune(now);
      if (buffer.packetCount === 0) this.buffers.delete(userId);
    }
  }
}
