/**
 * Where the app reads its config, relative to index.html. The `team` build configuration swaps this
 * file for config-url.team.ts (angular.json fileReplacements) so `pnpm start:team` reads
 * dev/config.team.json instead.
 */
export const CONFIG_URL = 'config.json';
