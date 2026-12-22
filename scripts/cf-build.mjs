// Команда сборки Workers Builds (`pnpm run cf:check`, она же Deploy command в настройках Cloudflare).
//
// Push в main внутри Workers Builds → полноценный прод-релиз `release.mjs --ci`: типы и тесты, закладка Time Travel,
// миграции D1, деплой, health check и откат. Любая другая ветка и локальный запуск → только проверка сборки:
// мини-апп и `wrangler deploy --dry-run`, ничего не загружается.
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Что делать в этой сборке: 'release' или 'check'. */
export function mode(env) {
  return env.WORKERS_CI === '1' && env.WORKERS_CI_BRANCH === 'main' ? 'release' : 'check';
}

export function commands(m) {
  return m === 'release'
    ? [['node', ['scripts/release.mjs', '--ci']]]
    : [
        ['pnpm', ['--filter', '@altynka/miniapp', 'build']],
        ['pnpm', ['--filter', '@altynka/worker', 'exec', 'wrangler', 'deploy', '--dry-run', '--env=']],
      ];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const m = mode(process.env);
  console.log(m === 'release' ? 'Workers Builds, main: релиз в прод.' : 'Только проверка сборки, без выкладки.');
  for (const [cmd, args] of commands(m)) {
    const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
