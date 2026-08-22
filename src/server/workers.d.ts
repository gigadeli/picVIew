/**
 * tsconfig で lib:"DOM" を有効にしているため（クライアントと同じプロジェクトで
 * 型チェックする都合）、DOM の CacheStorage 定義が Workers 版を隠してしまう。
 * Workers ランタイムだけが持つ `caches.default` をここで補う。
 */
declare global {
  interface CacheStorage {
    readonly default: Cache
  }
}

export {}
