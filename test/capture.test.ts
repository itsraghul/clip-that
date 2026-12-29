import { VoiceReceiver, type VoiceConnection } from "@discordjs/voice";
import { createCipheriv, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceCapture } from "../src/voice/capture.js";

const SPEAKING = 5; // voice gateway opcode that ties an SSRC to a user

/** Feeds real encrypted RTP packets through the real @discordjs/voice receiver. */
function setup() {
  const receiver = new VoiceReceiver({ state: { status: "signalling" } } as unknown as VoiceConnection);
  const secretKey = randomBytes(32);
  receiver.connectionData = {
    encryptionMode: "aead_aes256_gcm_rtpsize",
    nonceBuffer: Buffer.alloc(12),
    secretKey: new Uint8Array(secretKey),
  };
  const optedIn = new Set<string>();
  const capture = new VoiceCapture(receiver, (id) => optedIn.has(id));
  let counter = 0;
  const send = (ssrc: number, opus: Buffer, options: { corrupt?: boolean } = {}) => {
    const header = Buffer.alloc(12);
    header[0] = 0x80;
    header[1] = 0x78;
    header.writeUInt16BE(++counter, 2);
    header.writeUInt32BE(ssrc, 8);
    const nonce = Buffer.alloc(12);
    nonce.writeUInt32LE(counter, 0);
    const cipher = createCipheriv("aes-256-gcm", secretKey, nonce);
    cipher.setAAD(header);
    const body = Buffer.concat([cipher.update(opus), cipher.final()]);
    if (options.corrupt) body[0]! ^= 0xff;
    receiver.onUdpMessage(Buffer.concat([header, body, cipher.getAuthTag(), nonce.subarray(0, 4)]));
  };
  const join = (userId: string, ssrc: number) =>
    receiver.onWsPacket({ op: SPEAKING, d: { user_id: userId, ssrc, speaking: 1 } } as never);
  const heard = (userId: string) =>
    capture
      .snapshot(-Infinity, Infinity, userId)
      .flatMap((s) => s.bursts.flatMap((b) => b.packets.map((p) => p.toString())));
  return { capture, optedIn, send, join, heard };
}

describe("VoiceCapture", () => {
  let capture: VoiceCapture | undefined;
  afterEach(() => {
    capture?.stop();
    vi.restoreAllMocks();
  });

  it("buffers only opted-in people, from their very first packet", async () => {
    const s = setup();
    capture = s.capture;
    s.optedIn.add("alice");
    s.join("alice", 1);
    s.join("bob", 2);
    for (const n of ["one", "two", "three"]) {
      s.send(1, Buffer.from(n));
      s.send(2, Buffer.from(n));
    }
    await sleep(5);
    expect(s.heard("alice")).toEqual(["one", "two", "three"]);
    s.optedIn.add("bob"); // opting in later must not reveal anything said before
    expect(s.heard("bob")).toEqual([]);
  });

  it("starts mid-sentence on opt-in, and erases and stops on opt-out", async () => {
    const s = setup();
    capture = s.capture;
    s.join("alice", 1);
    s.send(1, Buffer.from("before"));
    s.optedIn.add("alice");
    s.capture.optedIn("alice");
    s.send(1, Buffer.from("after"));
    await sleep(5);
    expect(s.heard("alice")).toEqual(["after"]);

    s.optedIn.delete("alice");
    s.capture.forget("alice");
    s.send(1, Buffer.from("secret"));
    await sleep(5);
    s.optedIn.add("alice");
    expect(s.heard("alice")).toEqual([]);
  });

  it("keeps listening after a packet that can't be decrypted", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup();
    capture = s.capture;
    s.optedIn.add("alice");
    s.join("alice", 1);
    s.send(1, Buffer.from("one"));
    await sleep(5);
    s.send(1, Buffer.from("bad"), { corrupt: true });
    await sleep(5);
    s.send(1, Buffer.from("two"));
    await sleep(5);
    expect(s.heard("alice")).toEqual(["one", "two"]);
    expect(warn).toHaveBeenCalledOnce();
  });
});
