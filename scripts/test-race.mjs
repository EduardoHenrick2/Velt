// scripts/test-race.mjs
//
// Roda `go test -race ./...` num container Linux, porque o detector de corridas
// exige CGO e um compilador C (nao instalados no Windows de desenvolvimento).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const server = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'server');
const image = process.env.GO_IMAGE ?? 'golang:1.22-bookworm';
const args = [
  'run', '--rm',
  '-v', `${server}:/src`,
  '-v', 'velt-gomod:/go/pkg/mod',
  '-v', 'velt-gobuild:/root/.cache/go-build',
  '-w', '/src',
  '-e', 'CGO_ENABLED=1',
  ...(process.env.VELT_TEST_DATABASE_URL ? ['-e', `VELT_TEST_DATABASE_URL=${process.env.VELT_TEST_DATABASE_URL}`] : []),
  image, 'go', 'test', '-race', '-count=1', './...',
];
const r = spawnSync('docker', args, { stdio: 'inherit' });
process.exit(r.status ?? 1);
