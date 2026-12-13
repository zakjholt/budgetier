// Test stand-in for loot-core's #platform/server/connection: instead of
// posting to a Web Worker client, server events go straight to the
// in-process client listeners.
import { emit } from './bus';

export function init() {}
export function send(type: string, args?: unknown) {
  emit(type, args);
}
export function getNumClients() {
  return 1;
}
export function resetEvents() {}
