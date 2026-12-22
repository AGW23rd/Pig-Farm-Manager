import { handleApi } from './api.ts'
import type { Env } from './api.ts'
import { daily } from './daily.ts'

// Everything outside /api/ is a file of the app and is served before this code runs.
export default {
  fetch: (request: Request, env: Env) => handleApi(request, env),
  async scheduled(_: unknown, env: Env, context: { waitUntil(p: Promise<unknown>): void }) {
    context.waitUntil(daily(env).then((what) => console.log(what)))
  },
}
