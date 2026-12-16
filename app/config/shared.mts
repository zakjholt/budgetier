// Settings shared by the app build (vite.config.mts) and the tests
// (vitest.config.mts).
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Alias, Plugin } from 'vite';

export const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const vendorDir = path.resolve(appDir, '../vendor/actual');
export const packagesDir = path.join(vendorDir, 'packages');

export const sharedAliases: Alias[] = [
  {
    find: /^#actual-theme-source\/(.*)$/,
    replacement: path.join(packagesDir, 'component-library/src/themes/source/$1'),
  },
  // One copy of i18next for Signal and Actual. A second copy (the app's own
  // node_modules) is never initialised, so Signal's text came out with raw
  // {{placeholders}}.
  { find: /^i18next$/, replacement: path.join(vendorDir, 'node_modules/i18next') },
  { find: /^react-i18next$/, replacement: path.join(vendorDir, 'node_modules/react-i18next') },
  // The grammar Actual reads goal lines with. Core's package exports map
  // server files to .ts, so the .pegjs file needs its own name.
  {
    find: /^#goal-template-grammar$/,
    replacement: path.join(packagesDir, 'loot-core/src/server/budget/goal-template.pegjs'),
  },
];

// Signal is a phone app. Actual's components pick their narrow (phone)
// layout from the window width; this makes them always use it, so a tablet
// or a desktop preview still shows the phone screens.
export function forceNarrowLayout(): Plugin {
  const target = path.join(packagesDir, 'component-library/src/hooks/useResponsive.ts');
  const replacement = path.join(appDir, 'src/platform/useResponsive.ts');
  return {
    name: 'signal-force-narrow-layout',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!/useResponsive$/.test(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (resolved && path.resolve(resolved.id.split('?')[0]) === target) {
        return replacement;
      }
      return null;
    },
  };
}
