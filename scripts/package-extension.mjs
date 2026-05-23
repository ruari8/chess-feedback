import { mkdir, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

const outputDir = 'release';
const zipPath = `${outputDir}/chess-feedback-extension.zip`;
const files = [
  'extension/background.js',
  'extension/content-script.js',
  'extension/manifest.json',
  'extension/popup.css',
  'extension/popup.html',
  'extension/popup.js',
  'extension/README.md',
];

await mkdir(outputDir, { recursive: true });
await rm(zipPath, { force: true });

const result = spawnSync('zip', ['-j', zipPath, ...files], {
  encoding: 'utf8',
  stdio: 'pipe',
});

if (result.status !== 0) {
  process.stderr.write(result.stderr || result.stdout);
  throw new Error('Failed to package extension. Make sure `zip` is installed.');
}

process.stdout.write(`${zipPath}\n`);
