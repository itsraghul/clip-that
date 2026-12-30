import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commandData } from "../src/commands/index.js";
import { loadConfig } from "../src/config.js";
import { Store } from "../src/store/db.js";

const base = { DISCORD_TOKEN: "t", GUILD_ID: "g" };

describe("choosing who is recorded", () => {
  let dir: string;
  let store: Store | undefined;
  const open = (everyone: boolean) => {
    store?.close();
    return (store = new Store(dir, everyone));
  };
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "clip-that-store-"))));
  afterEach(() => {
    store?.close();
    store = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it("includes people who never chose, until they opt out", () => {
    const s = open(true);
    expect(s.isOptedIn("g", "alice")).toBe(true);
    s.optOut("g", "alice");
    expect(s.isOptedIn("g", "alice")).toBe(false);
    s.optIn("g", "alice");
    expect(s.isOptedIn("g", "alice")).toBe(true);
  });

  it("never forgets an opt-out, across restarts and setting changes", () => {
    open(false).optOut("g", "alice");
    expect(open(true).isOptedIn("g", "alice")).toBe(false);
    expect(open(false).isOptedIn("g", "alice")).toBe(false);
    expect(open(true).isOptedIn("g", "bob")).toBe(true);
    expect(open(false).isOptedIn("g", "bob")).toBe(false);
  });

  it("records only people who opt in unless RECORD_EVERYONE=true", () => {
    expect(loadConfig(base).recordEveryone).toBe(false);
    expect(loadConfig({ ...base, RECORD_EVERYONE: "" }).recordEveryone).toBe(false);
    expect(loadConfig({ ...base, RECORD_EVERYONE: "true" }).recordEveryone).toBe(true);
    expect(() => loadConfig({ ...base, RECORD_EVERYONE: "maybe" })).toThrow(/RECORD_EVERYONE/);
  });
});

it("upgrades a database from when clips could be videos", () => {
  const dir = mkdtempSync(join(tmpdir(), "clip-that-old-"));
  const old = new Database(join(dir, "clip-that.db"));
  old.exec(`
    CREATE TABLE clips (id TEXT PRIMARY KEY, guildId TEXT NOT NULL, channelId TEXT NOT NULL, messageId TEXT,
      requesterId TEXT NOT NULL, title TEXT NOT NULL, style TEXT NOT NULL, speakerIds TEXT NOT NULL, createdAt INTEGER NOT NULL);
    INSERT INTO clips VALUES ('1', 'g', 'c', 'm', 'u', 'Clip That', 'dramatic-zoom', '["u"]', 1);
    INSERT INTO clips VALUES ('2', 'g', 'c', 'm', 'u', 'Clip That', 'minion', '["u"]', 1);
  `);
  old.close();
  for (let open = 0; open < 2; open++) {
    const store = new Store(dir, true);
    expect(store.getClip("1")).toMatchObject({ voice: "normal", speakerIds: ["u"] });
    expect(store.getClip("2")!.voice).toBe("helium");
    store.close();
  }
  rmSync(dir, { recursive: true, force: true });
});

it("offers every voice as a style", () => {
  const clip = commandData.find((c) => c.name === "clip")!;
  const style = clip.options!.find((o) => o.name === "style") as { choices: { name: string }[] };
  expect(style.choices.map((c) => c.name)).toEqual([
    "Normal", "High pitch", "Helium", "Deep", "Robot", "Walkie-talkie", "Stadium", "Slow motion",
  ]);
});
