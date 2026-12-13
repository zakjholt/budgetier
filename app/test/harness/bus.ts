// Event bus shared by the in-process server and client connection shims.
type Listener = (args: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

export function emit(name: string, args: unknown) {
  for (const cb of listeners.get(name) ?? []) cb(args);
}

export function on(name: string, cb: Listener) {
  let set = listeners.get(name);
  if (!set) listeners.set(name, (set = new Set()));
  set.add(cb);
  return () => set!.delete(cb);
}

export function off(name: string) {
  listeners.delete(name);
}
