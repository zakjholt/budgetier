// Loaded into the engine's web worker before Actual's engine (see
// platform/backend-worker.js), so the engine's fetch goes through the
// storage router. With no Budgetier stores added the router sends every
// request on untouched.
import { StorageRouter } from './router';

type WorkerScope = {
  fetch: typeof fetch;
  __budgetierStorage?: StorageRouter;
};

const scope = globalThis as unknown as WorkerScope;

if (!scope.__budgetierStorage) {
  const router = new StorageRouter(scope.fetch.bind(globalThis));
  scope.fetch = router.fetch as typeof fetch;
  scope.__budgetierStorage = router;
}
