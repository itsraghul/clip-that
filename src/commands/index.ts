import {
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from "discord.js";
import type { ClipService } from "../clip/createClip.js";
import type { Config } from "../config.js";
import type { Store } from "../store/db.js";
import { UserError } from "../types.js";
import type { VoiceManager } from "../voice/connection.js";
import { clip, clipButton, deleteButton, voiceButton } from "./clip.js";
import { join } from "./join.js";
import { leave } from "./leave.js";
import { optin } from "./optin.js";
import { optout } from "./optout.js";

export type Bot = { config: Config; store: Store; voice: VoiceManager; clips: ClipService };
export type CommandInteraction = ChatInputCommandInteraction<"cached">;

export type Command = {
  data: { name: string; toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody };
  run: (interaction: CommandInteraction, bot: Bot) => Promise<void>;
};

const commands: Record<string, Command> = { join, leave, optin, optout, clip };

export const commandData = Object.values(commands).map((c) => c.data.toJSON());

export async function handleCommand(interaction: CommandInteraction, bot: Bot): Promise<void> {
  const command = commands[interaction.commandName];
  if (command) await guard(interaction, () => command.run(interaction, bot));
}

export async function handleButton(interaction: ButtonInteraction<"cached">, bot: Bot): Promise<void> {
  const [action, id] = interaction.customId.split(":");
  await guard(interaction, async () => {
    if (action === "clip-it") await clipButton(interaction, bot);
    else if (action === "voice" && id) await voiceButton(interaction, bot, id);
    else if (action === "delete" && id) await deleteButton(interaction, bot, id);
  });
}

/** Show expected problems to the person who asked; log the rest and keep the message vague. */
async function guard(interaction: CommandInteraction | ButtonInteraction<"cached">, run: () => Promise<void>) {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof UserError)) console.error("[command] failed:", error);
    const content = error instanceof UserError ? error.message : "Something went wrong. Please try again.";
    try {
      const acknowledged = interaction.deferred || interaction.replied;
      if (acknowledged && interaction.ephemeral !== null) {
        await interaction.editReply({ content }); // replaces "Clipping..."
      } else if (acknowledged) {
        // Change voice and Delete use deferUpdate, where editing the reply would overwrite the clip itself.
        await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
      } else {
        await interaction.reply({ content, flags: MessageFlags.Ephemeral });
      }
    } catch (replyError) {
      console.error("[command] could not report the problem:", replyError);
    }
  }
}
