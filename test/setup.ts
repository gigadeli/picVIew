import { applyD1Migrations, env } from 'cloudflare:test'

// 各テストファイルの実行前に、空の D1 へマイグレーションを流す
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
