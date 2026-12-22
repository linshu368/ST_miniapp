import type { CommandSpec } from '../command';
import { accountCommands } from './account';
import { characterEliminationCommands } from './character-elimination';
import { characterCommands } from './characters';
import { configCommands } from './config';
import { contentCommands } from './content';
import { continuationCommands } from './continuations';
import { freeZoneCommands } from './free-zone';
import { statusBarCommands } from './status-bar';
import { toolCommands } from './tools';
import { modelProviderCommands } from './model-providers';
import { creatorManualCommands, playerManualCommands } from './player-manual';

export const COMMANDS: CommandSpec[] = [
  ...accountCommands,
  ...configCommands,
  ...characterCommands,
  ...characterEliminationCommands,
  ...contentCommands,
  ...toolCommands,
  ...freeZoneCommands,
  ...statusBarCommands,
  ...continuationCommands,
  ...modelProviderCommands,
  ...playerManualCommands,
  ...creatorManualCommands,
];
