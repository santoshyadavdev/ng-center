#!/usr/bin/env node
import { handleError, main } from './cli/main.js';
import { mainTeam } from './cli/team.js';

const argv = process.argv.slice(2);
const write = (s: string) => void process.stdout.write(s);
const team = mainTeam(argv, write, process.env, process.cwd());
process.exitCode = team ? await team.catch((err: unknown) => handleError(err, write)) : main(argv);
