/// <reference types="@cloudflare/vitest-pool-workers/types" />

import type { D1Migration } from '@cloudflare/vitest-pool-workers'

declare global {
  namespace Cloudflare {
    // vitest.config.ts の miniflare.bindings で渡しているテスト専用バインディング
    interface Env {
      TEST_MIGRATIONS: D1Migration[]
    }
  }
}

export {}
