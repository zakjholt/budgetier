// Globals that Actual's web code sets on window (declared in its own
// entry point, which Signal replaces).
import type { NavigateFunction } from 'react-router';

declare global {
  interface Window {
    __navigate?: NavigateFunction;
    __actionsForMenu: Record<string, (...args: never[]) => unknown>;
    $send: unknown;
  }
}

export {};
