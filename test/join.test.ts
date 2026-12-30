import { Collection } from "discord.js";
import { expect, it, vi } from "vitest";
import { join, REPO_URL } from "../src/commands/join.js";

it("announces who is recorded, with Clip it and a link to run your own copy", async () => {
  const editReply = vi.fn(async (_message: { content: string; components: { toJSON(): unknown }[] }) => {});
  const channel = {
    id: "v",
    toString: () => "<#v>",
    permissionsFor: () => ({ has: () => true }),
    members: new Collection([["a", { id: "a", displayName: "Maya", user: { bot: false } }]]),
  };
  const interaction = { guildId: "g", member: { voice: { channel } }, client: { user: {} }, deferReply: async () => {}, editReply };
  const bot = {
    voice: { channelId: () => null, join: async () => {} },
    store: { isOptedIn: () => true },
    config: { recordEveryone: true },
  };
  await join.run(interaction as never, bot as never);
  const message = editReply.mock.calls[0]![0];
  expect(message.content).toMatch(/Recording <#v> for clips/);
  expect(message.content).toMatch(/Maya/);
  expect(message.components[0]!.toJSON()).toMatchObject({
    components: [{ custom_id: "clip-it" }, { label: "Get this bot", url: REPO_URL }],
  });
});
