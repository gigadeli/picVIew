import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-pool-workers'

export default defineConfig(async () => {
  // マイグレーションを読み込んでバインディング経由でテスト側へ渡し、
  // setup で各テストの D1 に適用する
  const migrations = await readD1Migrations(
    fileURLToPath(new URL('./migrations', import.meta.url)),
  )

  return {
    plugins: [
      cloudflareTest({
        miniflare: {
          // wrangler.jsonc を読ませると assets.directory (dist/client) の存在を
          // 要求されてしまうため、テスト用のバインディングだけ手で定義する。
          compatibilityDate: '2025-10-11',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: ['DB'],
          // 本番では Workers Static Assets が提供するバインディング。
          // テストでは資産を配らないので、HTML を返すだけのスタブを噛ませる。
          serviceBindings: {
            ASSETS: () =>
              new Response('<!doctype html><title>picVIew</title>', {
                headers: { 'content-type': 'text/html; charset=utf-8' },
              }),
          },
          bindings: {
            COOKIE_SECRET: 'test-only-secret',
            // ADMIN_PASSWORD_MIN_LENGTH(12) 以上にすること。
            // 短いと管理APIが「設定漏れ」として 503 を返す
            ADMIN_PASSWORD: 'test-only-admin-password',
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: {
      setupFiles: ['./test/setup.ts'],
    },
  }
})
