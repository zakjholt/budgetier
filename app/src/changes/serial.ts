// A budget preview captures what the engine writes while it runs, so two
// can't overlap. Calls made through here run one at a time, in order.
let chain: Promise<unknown> = Promise.resolve();

export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}
