// Copy the repo README and LICENSE into the package before packing, so npm shows them.
import { copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

for (const name of ['README.md', 'LICENSE']) {
  copyFileSync(fileURLToPath(new URL(`../../../${name}`, import.meta.url)), fileURLToPath(new URL(`../${name}`, import.meta.url)));
}
