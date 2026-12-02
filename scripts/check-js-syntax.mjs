import { globSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const files = globSync(['js/*.js', 'scripts/*.mjs', 'tests/**/*.{js,mjs}', 'playwright*.config.js', 'sw.js']).sort();
for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
    if (result.status !== 0) process.exitCode = 1;
}
console.log(`Syntax checked ${files.length} JavaScript files.`);
