import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { VoiceId } from "../clip/voices.js";

export type ClipRecord = {
  id: string;
  guildId: string;
  channelId: string;
  /** Null until the clip has been posted. */
  messageId: string | null;
  requesterId: string;
  voice: VoiceId;
  speakerIds: string[];
  createdAt: number;
};

type Row = Omit<ClipRecord, "speakerIds"> & { speakerIds: string };

export class Store {
  private readonly db: Database.Database;
  /** Checked for every 20 ms voice packet, so it is kept in memory. */
  private readonly optIns: Set<string>;
  private readonly optOuts: Set<string>;

  /** With `recordEveryone`, people count as opted in until they opt out. */
  constructor(
    dataDir: string,
    readonly recordEveryone: boolean,
  ) {
    if (dataDir !== ":memory:") mkdirSync(dataDir, { recursive: true });
    this.db = new Database(dataDir === ":memory:" ? dataDir : join(dataDir, "clip-that.db"));
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS opt_ins (
        guildId TEXT NOT NULL,
        userId TEXT NOT NULL,
        PRIMARY KEY (guildId, userId)
      );
      CREATE TABLE IF NOT EXISTS opt_outs (
        guildId TEXT NOT NULL,
        userId TEXT NOT NULL,
        PRIMARY KEY (guildId, userId)
      );
      CREATE TABLE IF NOT EXISTS clips (
        id TEXT PRIMARY KEY,
        guildId TEXT NOT NULL,
        channelId TEXT NOT NULL,
        messageId TEXT,
        requesterId TEXT NOT NULL,
        voice TEXT NOT NULL,
        speakerIds TEXT NOT NULL,
        createdAt INTEGER NOT NULL
      );
    `);
    this.migrate();
    this.db.exec("UPDATE clips SET voice = 'helium' WHERE voice = 'minion'"); // renamed
    this.optIns = this.loadPeople("opt_ins");
    this.optOuts = this.loadPeople("opt_outs");
  }

  /** Databases from when clips could also be videos have a title and a style instead of a voice. */
  private migrate(): void {
    const columns = this.db.pragma("table_info(clips)") as { name: string }[];
    if (!columns.some((c) => c.name === "style")) return;
    this.db.exec(`
      BEGIN;
      ALTER TABLE clips DROP COLUMN title;
      ALTER TABLE clips RENAME COLUMN style TO voice;
      UPDATE clips SET voice = 'normal' WHERE voice IN ('dramatic-zoom', 'breaking-news', 'nature-documentary');
      COMMIT;
    `);
  }

  private loadPeople(table: "opt_ins" | "opt_outs"): Set<string> {
    const rows = this.db.prepare(`SELECT guildId, userId FROM ${table}`).all() as { guildId: string; userId: string }[];
    return new Set(rows.map((r) => `${r.guildId}:${r.userId}`));
  }

  isOptedIn(guildId: string, userId: string): boolean {
    const key = `${guildId}:${userId}`;
    return !this.optOuts.has(key) && (this.recordEveryone || this.optIns.has(key));
  }

  optIn(guildId: string, userId: string): void {
    this.db.prepare("INSERT OR IGNORE INTO opt_ins VALUES (?, ?)").run(guildId, userId);
    this.db.prepare("DELETE FROM opt_outs WHERE guildId = ? AND userId = ?").run(guildId, userId);
    this.optIns.add(`${guildId}:${userId}`);
    this.optOuts.delete(`${guildId}:${userId}`);
  }

  optOut(guildId: string, userId: string): void {
    this.optOuts.add(`${guildId}:${userId}`); // first, so buffering stops even if the disk is slow
    this.optIns.delete(`${guildId}:${userId}`);
    this.db.prepare("INSERT OR IGNORE INTO opt_outs VALUES (?, ?)").run(guildId, userId);
    this.db.prepare("DELETE FROM opt_ins WHERE guildId = ? AND userId = ?").run(guildId, userId);
  }

  addClip(clip: ClipRecord): void {
    this.db
      .prepare(
        `INSERT INTO clips (id, guildId, channelId, messageId, requesterId, voice, speakerIds, createdAt)
         VALUES (@id, @guildId, @channelId, @messageId, @requesterId, @voice, @speakerIds, @createdAt)`,
      )
      .run({ ...clip, speakerIds: JSON.stringify(clip.speakerIds) });
  }

  getClip(id: string): ClipRecord | undefined {
    const row = this.db.prepare("SELECT * FROM clips WHERE id = ?").get(id) as Row | undefined;
    return row && { ...row, speakerIds: JSON.parse(row.speakerIds) as string[] };
  }

  setPosted(id: string, channelId: string, messageId: string): void {
    this.db.prepare("UPDATE clips SET channelId = ?, messageId = ? WHERE id = ?").run(channelId, messageId, id);
  }

  setVoice(id: string, voice: VoiceId): void {
    this.db.prepare("UPDATE clips SET voice = ? WHERE id = ?").run(voice, id);
  }

  deleteClip(id: string): void {
    this.db.prepare("DELETE FROM clips WHERE id = ?").run(id);
  }

  /** Clips that never got posted because the bot stopped part-way through. */
  deleteUnposted(): void {
    this.db.prepare("DELETE FROM clips WHERE messageId IS NULL").run();
  }

  close(): void {
    this.db.close();
  }
}
