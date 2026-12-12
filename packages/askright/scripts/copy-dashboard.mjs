// Copy the built Angular dashboard into dist/ui (not dist/dashboard: that holds the compiled server code) so the npm package can serve it.
// Missing build output is not an error: the CLI then explains how to build the dashboard.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const from = fileURLToPath(new URL('../../dashboard/dist/dashboard/browser', import.meta.url));
const to = fileURLToPath(new URL('../dist/ui', import.meta.url));
rmSync(to, { recursive: true, force: true });
if (existsSync(from)) cpSync(from, to, { recursive: true });
else console.warn(`askright: no dashboard build at ${from}; \`askright dashboard\` will not have a UI.`);
