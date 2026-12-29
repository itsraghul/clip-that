import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { StyleId } from "../types.js";

export type ClipRecord = {
  id: string;
  guildId: string;
  channelId: string;
  /** Null until the clip has been posted. */
  messageId: string | null;
  requesterId: string;
  title: string;
  style: StyleId;
  speakerIds: string[];
  createdAt: number;
};

type Row = Omit<ClipRecord, "speakerIds"> & { speakerIds: string };

export class Store {
  private readonly db: Database.Database;
  /** Checked for every 20 ms voice packet, so it is kept in memory. */
  private readonly optIns: Set<string>;

  constructor(dataDir: string) {
    if (dataDir !== ":memory:") mkdirSync(dataDir, { recursive: true });
    this.db = new Database(dataDir === ":memory:" ? dataDir : join(dataDir, "clip-that.db"));
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS opt_ins (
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
        title TEXT NOT NULL,
        style TEXT NOT NULL,
        speakerIds TEXT NOT NULL,
        createdAt INTEGER NOT NULL
      );
    `);
    const rows = this.db.prepare("SELECT guildId, userId FROM opt_ins").all() as { guildId: string; userId: string }[];
    this.optIns = new Set(rows.map((r) => `${r.guildId}:${r.userId}`));
  }

  isOptedIn(guildId: string, userId: string): boolean {
    return this.optIns.has(`${guildId}:${userId}`);
  }

  optIn(guildId: string, userId: string): void {
    this.db.prepare("INSERT OR IGNORE INTO opt_ins VALUES (?, ?)").run(guildId, userId);
    this.optIns.add(`${guildId}:${userId}`);
  }

  optOut(guildId: string, userId: string): void {
    this.optIns.delete(`${guildId}:${userId}`);
    this.db.prepare("DELETE FROM opt_ins WHERE guildId = ? AND userId = ?").run(guildId, userId);
  }

  addClip(clip: ClipRecord): void {
    this.db
      .prepare(
        `INSERT INTO clips (id, guildId, channelId, messageId, requesterId, title, style, speakerIds, createdAt)
         VALUES (@id, @guildId, @channelId, @messageId, @requesterId, @title, @style, @speakerIds, @createdAt)`,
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

  setStyle(id: string, style: StyleId): void {
    this.db.prepare("UPDATE clips SET style = ? WHERE id = ?").run(style, id);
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
