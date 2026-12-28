import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('db:reset clears only the embedded database and its SQLite sidecars before reseeding', (t) => {
  const host = mkdtempSync(join(realpathSync(tmpdir()), 'vibe-coach-reset-'))
  t.after(() => rmSync(host, { recursive: true, force: true }))
  const engine = join(host, '.vibe-coach')
  const server = join(engine, 'server')
  mkdirSync(server, { recursive: true })
  mkdirSync(join(host, 'data'))
  mkdirSync(join(engine, 'data'))

  writeFileSync(join(engine, 'package.json'), '{"type":"module"}')
  for (const name of ['reset-db', 'paths', 'sync-db']) {
    copyFileSync(new URL(`../server/${name}.ts`, import.meta.url), join(server, `${name}.js`))
  }
  writeFileSync(join(engine, 'vibe-coach.project.js'), `
    export const EMBEDDED_INSTALL = { hostRepositoryRootRelativePath: '..' }
    export const PROJECT_CONTEXT = { researchDirectory: ['research'] }
  `)
  writeFileSync(join(server, 'db.js'), `
    import assert from 'node:assert/strict'
    import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
    import { DB_PATH } from './paths.js'

    export function initializeDatabase() {
      for (const suffix of ['-shm', '-wal']) {
        assert.equal(existsSync(DB_PATH + suffix), false, DB_PATH + suffix + ' survived until sync')
      }
      writeFileSync(DB_PATH, 'initialized', { flag: 'wx' })
    }
    export function syncSeedData() {
      appendFileSync(DB_PATH, ' and seeded')
    }
  `)

  const db = join(engine, 'data', 'vibe-coach.sqlite')
  const sidecars = [`${db}-shm`, `${db}-wal`]
  const hostDb = join(host, 'data', 'vibe-coach.sqlite')
  const otherDb = join(engine, 'data', 'other.sqlite')
  const keep = [
    hostDb, `${hostDb}-shm`, `${hostDb}-wal`, `${db}.bak`,
    otherDb, `${otherDb}-shm`, `${otherDb}-wal`,
  ]
  for (const file of keep) writeFileSync(file, file)

  for (const alreadyRemoved of [[], [db], [db, `${db}-shm`], [db, ...sidecars]]) {
    for (const file of [db, ...sidecars]) writeFileSync(file, file)
    for (const file of alreadyRemoved) rmSync(file)

    execFileSync(process.execPath, [
      '--permission', `--allow-fs-read=${host}`, `--allow-fs-write=${host}`, join(server, 'reset-db.js'),
    ], { cwd: host, env: {} })

    assert.equal(readFileSync(db, 'utf8'), 'initialized and seeded')
    for (const file of sidecars) assert.equal(existsSync(file), false, file)
    for (const file of keep) assert.equal(readFileSync(file, 'utf8'), file)
  }
})
