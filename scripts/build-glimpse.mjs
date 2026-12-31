import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const inRepoSource = path.join(root, 'Glims', 'glims-web');
const localConfig = path.join(root, '.glims-source.local.json');
const localSource = existsSync(localConfig)
  ? JSON.parse(readFileSync(localConfig, 'utf8')).source
  : undefined;
const source =
  process.env.GLIMS_WEB_SOURCE ||
  localSource ||
  (existsSync(path.join(inRepoSource, 'package.json')) ? inRepoSource : undefined);
if (process.env.GLIMS_WEB_ORIGIN) {
  console.log('Glims is served by its independent deployment; skipping local export.');
  process.exit(0);
}
if (!source) {
  throw new Error('Set GLIMS_WEB_ORIGIN to the independent Glims deployment, or ensure Glims/glims-web is present.');
}
const app = path.resolve(source);
const target = path.join(root, 'website/public/glims');
const staging = path.join(root, 'website/public/.glimpse-staging');

function run(args) {
  const npmCli = process.env.npm_execpath;
  const result = spawnSync(npmCli ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm'),
    npmCli ? [npmCli, ...args] : args, {
      cwd: app,
      stdio: 'inherit',
      shell: !npmCli && process.platform === 'win32',
      env: {
        ...process.env,
        EXPO_NO_METRO_WORKSPACE_ROOT: '1',
        EXPO_PUBLIC_APP_ORIGIN: 'https://rearvy.com/glims',
      },
    });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Glims ${args.join(' ')} failed (${result.status})`);
}

if (!existsSync(path.join(app, 'node_modules/expo/package.json'))) {
  run(['ci', '--include=dev', '--no-audit', '--no-fund']);
}
// Do not contend with a standalone Glims release writing its normal dist folder.
const output = path.join(app, '.expo', `rearvy-web-export-${process.pid}`);
run(['run', 'build:web', '--', '--output-dir', output]);
const html = readFileSync(path.join(output, 'index.html'), 'utf8');
if (!html.includes('/glims/_expo/')) throw new Error('Glims export must use the /glims base URL');

// Only replace our generated directories after a successful export.
for (const directory of [target, staging]) {
  if (path.dirname(directory) !== path.join(root, 'website/public')) throw new Error('Invalid staging path');
}
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
cpSync(output, staging, { recursive: true });
rmSync(target, { recursive: true, force: true });
try {
  renameSync(staging, target);
} catch (error) {
  // Windows development-server watchers can hold a directory open while it is
  // being replaced. The export is already complete and validated at this point.
  if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code)) throw error;
  mkdirSync(target, { recursive: true });
  cpSync(staging, target, { recursive: true });
  rmSync(staging, { recursive: true, force: true });
}
if (path.dirname(output) !== path.join(app, '.expo')) throw new Error('Invalid export path');
rmSync(output, { recursive: true, force: true });
console.log('Staged the Glims app at /glims');
