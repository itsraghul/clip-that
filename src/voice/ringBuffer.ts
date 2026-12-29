/** Discord sends one Opus packet per 20 ms of speech. */
export const PACKET_MS = 20;
export const BUFFER_MS = 60_000;

/** A packet arriving this much later than expected means the speaker paused (or packets were lost). */
const GAP_MS = 100;

/** Back-to-back packets. Packet `i` plays at `start + i * PACKET_MS`. */
export type Burst = { start: number; packets: Buffer[] };

/**
 * Holds one speaker's last 60 seconds as compressed Opus.
 *
 * Discord sends nothing during silence, so each burst of speech is stamped on arrival and
 * its packets are laid out 20 ms apart. Network jitter only ever makes packets late, so the
 * least-delayed packet in a burst gives the best estimate of when the burst really started.
 */
export class SpeakerBuffer {
  private bursts: Burst[] = [];

  push(packet: Buffer, arrivedAt: number): void {
    const last = this.bursts.at(-1);
    if (last) {
      const expected = last.start + last.packets.length * PACKET_MS;
      if (arrivedAt - expected <= GAP_MS) {
        const previous = this.bursts.at(-2);
        const earliest = previous ? previous.start + previous.packets.length * PACKET_MS : -Infinity;
        const impliedStart = arrivedAt - last.packets.length * PACKET_MS;
        last.start = Math.max(earliest, Math.min(last.start, impliedStart));
        last.packets.push(packet);
        this.prune(arrivedAt);
        return;
      }
    }
    this.bursts.push({ start: arrivedAt, packets: [packet] });
    this.prune(arrivedAt);
  }

  /** Forget everything older than 60 seconds. */
  prune(now: number): void {
    const cutoff = now - BUFFER_MS;
    while (this.bursts.length > 0) {
      const first = this.bursts[0]!;
      const expired = Math.min(first.packets.length, Math.max(0, Math.ceil((cutoff - first.start) / PACKET_MS)));
      if (expired === 0) return;
      if (expired < first.packets.length) {
        first.packets.splice(0, expired);
        first.start += expired * PACKET_MS;
        return;
      }
      this.bursts.shift();
    }
  }

  /** Copy of the packets that start inside [from, to). Later pushes don't affect it. */
  snapshot(from: number, to: number): Burst[] {
    const result: Burst[] = [];
    for (const burst of this.bursts) {
      const first = Math.max(0, Math.ceil((from - burst.start) / PACKET_MS));
      const end = Math.min(burst.packets.length, Math.ceil((to - burst.start) / PACKET_MS));
      if (end > first) {
        result.push({ start: burst.start + first * PACKET_MS, packets: burst.packets.slice(first, end) });
      }
    }
    return result;
  }

  get packetCount(): number {
    return this.bursts.reduce((n, b) => n + b.packets.length, 0);
  }
}
