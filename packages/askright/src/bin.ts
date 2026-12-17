#!/usr/bin/env node
import { handleError, main } from './cli/main.js';
import { mainSkillsOnline } from './cli/skills.js';
import { mainTeam } from './cli/team.js';

const argv = process.argv.slice(2);
const write = (s: string) => void process.stdout.write(s);
const pending = mainTeam(argv, write, process.env, process.cwd()) ?? mainSkillsOnline(argv, write, process.env, process.cwd());
process.exitCode = pending ? await pending.catch((err: unknown) => handleError(err, write)) : main(argv);
