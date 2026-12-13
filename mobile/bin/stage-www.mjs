// Copies Signal's mobile web build (app/dist-mobile, from `npm run build:mobile`)
// into www/ for Capacitor to put into the iPhone and Android apps. Source maps
// are left out: nothing on a phone reads them and they triple the app's size.
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const webBuildDir = path.resolve(here, '../../app/dist-mobile');
const wwwDir = path.resolve(here, '../www');

if (!existsSync(webBuildDir)) {
  console.error('No app/dist-mobile yet. Run `npm run build:mobile` first.');
  process.exit(1);
}
rmSync(wwwDir, { recursive: true, force: true });
cpSync(webBuildDir, wwwDir, {
  recursive: true,
  filter: src => !src.endsWith('.map'),
});
