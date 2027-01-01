import type { BotConfig } from "@/helpers/runtime/config.js";
import type { FeatureCommand } from "@/helpers/commands/command.js";
import { DiscoverCommand } from "@/src/commands/discover.js";
import { ArchiveCommand } from "@/src/commands/archive.js";
import { CommunityCommand } from "@/src/commands/community.js";
import { PlayCommand } from "@/src/commands/play.js";
import { ProfileCommand } from "@/src/commands/profile.js";
import { SettingsCommand } from "@/src/commands/settings.js";
import { CustomRoleCommand } from "@/src/commands/custom-role.js";
import { MusicCommand } from "@/src/commands/music.js";
import { TimelineCommand } from "@/src/commands/timeline.js";
import { IndustryCommand } from "@/src/commands/industry.js";
import { IdentifyCommand } from "@/src/commands/identify.js";
import { ExchangeCommand } from "@/src/commands/exchange.js";
import { RelayCommand } from "@/src/commands/relay.js";
import { WorkshopCommand } from "@/src/commands/workshop.js";
import { CapsuleCommand } from "@/src/commands/capsule.js";
import { CouncilCommand } from "@/src/commands/council.js";
import { ExpeditionCommand } from "@/src/commands/expedition.js";
import { CasebookCommand } from "@/src/commands/casebook.js";
import { HelpCommand } from "@/src/standalone/help.js";
import { PrivacyCommand } from "@/src/standalone/privacy.js";
import { FeedbackCommand } from "@/src/standalone/feedback.js";
import { LogCommand } from "@/src/standalone/log.js";
import { PlannedCommand } from "@/src/standalone/planned.js";
import { BotModeratorsCommand } from "@/src/standalone/moderators.js";
import { TimestampCommand } from "@/src/standalone/timestamp.js";
import { InviteCommand } from "@/src/standalone/invite.js";
import { ConvertLinksCommand } from "@/src/standalone/convertlinks.js";
import { AdminLoginCommand } from "@/src/standalone/admin-login.js";
import { GitHubCommand } from "@/src/standalone/github.js";
import { MarketCommand } from "@/src/standalone/market.js";

export function createCommandRegistry(config: BotConfig): FeatureCommand[] {
  const commands: FeatureCommand[] = [
    new DiscoverCommand(config),
    new TimelineCommand(config),
    new IndustryCommand(config),
    new IdentifyCommand(config),
    new ExchangeCommand(config),
    new RelayCommand(),
    new WorkshopCommand(),
    new CapsuleCommand(),
    new CouncilCommand(),
    new ExpeditionCommand(config),
    new CasebookCommand(config),
    new ArchiveCommand(config),
    new CommunityCommand(config),
    new PlayCommand(),
    new ProfileCommand(config),
    new CustomRoleCommand(),
    new SettingsCommand(config),
    new MusicCommand(config),
    new HelpCommand(),
    new PrivacyCommand(),
    new FeedbackCommand(config.botFeedbackChannelId),
    new LogCommand(config.botModeratorGuildId, config.adminDiscordId),
    new PlannedCommand(config.botModeratorGuildId),
    new BotModeratorsCommand(config.botModeratorGuildId, config.adminDiscordId),
    new TimestampCommand(),
    new InviteCommand(config),
    new ConvertLinksCommand(config),
    new AdminLoginCommand(config),
    new GitHubCommand(config),
    new MarketCommand(config),
  ];

  const names = new Set<string>();
  for (const command of commands) {
    if (names.has(command.data.name)) throw new Error(`Duplicate command: /${command.data.name}`);
    names.add(command.data.name);
  }

  return commands;
}
