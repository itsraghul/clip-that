import type { SttProvider } from "../config.js";
import type { Word } from "../types.js";
import { AUDIBLE, FPS, to16k, wav } from "./audio.js";

export interface Transcriber {
  /** Word times are in seconds from the start of `pcm` (48 kHz mono). */
  transcribe(pcm: Int16Array): Promise<Word[]>;
}

type Options = { provider: SttProvider; apiKey: string; language?: string };

export function createTranscriber(options: Options): Transcriber {
  return options.provider === "deepgram" ? deepgram(options) : whisper(options);
}

function deepgram({ apiKey, language }: Options): Transcriber {
  const query = new URLSearchParams({
    model: "nova-3",
    smart_format: "true",
    language: language ?? "multi", // follows speakers who switch language mid-sentence
  });
  return {
    async transcribe(pcm) {
      const json = (await post(`https://api.deepgram.com/v1/listen?${query}`, {
        headers: { Authorization: `Token ${apiKey}`, "Content-Type": "audio/wav" },
        body: new Uint8Array(wav(to16k(pcm), 16_000)),
      })) as {
        results?: { channels?: { alternatives?: { words?: { word: string; punctuated_word?: string; start: number; end: number }[] }[] }[] };
      };
      const words = json.results?.channels?.[0]?.alternatives?.[0]?.words ?? [];
      return words.map((w) => ({ text: w.punctuated_word ?? w.word, start: w.start, end: w.end }));
    },
  };
}

/** Groq and OpenAI share the same Whisper endpoint format. */
function whisper({ provider, apiKey, language }: Options): Transcriber {
  const [url, model] =
    provider === "groq"
      ? ["https://api.groq.com/openai/v1/audio/transcriptions", "whisper-large-v3-turbo"]
      : ["https://api.openai.com/v1/audio/transcriptions", "whisper-1"];
  return {
    async transcribe(pcm) {
      const form = new FormData();
      form.set("file", new Blob([new Uint8Array(wav(to16k(pcm), 16_000))], { type: "audio/wav" }), "speaker.wav");
      form.set("model", model);
      form.set("response_format", "verbose_json");
      form.append("timestamp_granularities[]", "word");
      if (language) form.set("language", language);
      const json = (await post(url, { headers: { Authorization: `Bearer ${apiKey}` }, body: form })) as {
        words?: { word: string; start: number; end: number }[];
      };
      return (json.words ?? []).map((w) => ({ text: w.word.trim(), start: w.start, end: w.end }));
    },
  };
}

async function post(url: string, init: { headers: Record<string, string>; body: RequestInit["body"] }): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const last = attempt === 2;
    let response: Response;
    try {
      response = await fetch(url, { method: "POST", ...init, signal: AbortSignal.timeout(15_000) });
    } catch (error) {
      if (last) throw error;
      continue;
    }
    if (response.ok) return response.json();
    const retryable = response.status === 429 || response.status >= 500;
    if (last || !retryable) {
      throw new Error(`${new URL(url).host} answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Speech-to-text models invent words during silence, so drop any that don't line up with sound. */
export function dropSilentWords(words: Word[], envelope: number[]): Word[] {
  return words.filter((w) => {
    if (!w.text || !(w.end >= w.start)) return false;
    const from = Math.max(0, Math.floor((w.start - 0.15) * FPS));
    const to = Math.ceil((w.end + 0.15) * FPS);
    return envelope.slice(from, to).some((level) => level > AUDIBLE);
  });
}
