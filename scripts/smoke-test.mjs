// End-to-end smoke test of a published (or packed) capacitor-plugin-standard-version.
//
// Usage:
//   node scripts/smoke-test.mjs <name>@<version>      install that exact version from the npm registry
//   node scripts/smoke-test.mjs ./path/to/package.tgz  install an `npm pack` tarball
//
// Options:
//   --wait-timeout=<seconds>  registry mode: how long to wait for the version to appear (default 1800)
//   --poll-interval=<seconds> registry mode: delay between `npm view` polls (default 20)
//   --no-prerelease           skip the `--prerelease alpha` case
//   --keep                    keep the temp directories for debugging
//
// For each case it builds a fresh fixture plugin repository (scripts/plugin-fixture.mjs), installs the
// package into it with `npm install --no-save`, runs node_modules/.bin/capacitor-plugin-standard-version
// and checks the bump, the changelog, the release commit and the tag. Any mismatch exits non-zero.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { createFixture, FIXTURE_COMMITS, GIT_ENV } from './plugin-fixture.mjs'

const BIN = 'capacitor-plugin-standard-version'

function parseArgs(argv) {
  const options = {
    waitTimeout: 1800,
    pollInterval: 20,
    prerelease: true,
    keep: false,
    spec: undefined,
  }
  for (const arg of argv) {
    if (arg.startsWith('--wait-timeout='))
      options.waitTimeout = Number(arg.slice('--wait-timeout='.length))
    else if (arg.startsWith('--poll-interval='))
      options.pollInterval = Number(arg.slice('--poll-interval='.length))
    else if (arg === '--no-prerelease')
      options.prerelease = false
    else if (arg === '--keep')
      options.keep = true
    else if (arg.startsWith('--'))
      fail(`unknown option ${arg}`)
    else if (options.spec)
      fail(`unexpected argument ${arg}`)
    else
      options.spec = arg
  }
  if (!options.spec)
    fail('usage: node scripts/smoke-test.mjs <name>@<version> | <path/to/package.tgz> [--wait-timeout=1800] [--poll-interval=20] [--no-prerelease] [--keep]')
  return options
}

class SmokeFailure extends Error {}

/** Throws, so `finally` blocks still remove the temp directories; main() reports and exits 1. */
function fail(message) {
  throw new SmokeFailure(message)
}

function report(message) {
  console.error(`\n::error::smoke test failed: ${message.split('\n')[0]}`)
  console.error(`\n${'!'.repeat(72)}\nSMOKE TEST FAILED: ${message}\n${'!'.repeat(72)}`)
  process.exit(1)
}

/** Splits `@scope/name@1.2.3` or `name@1.2.3` into name and version. */
function parseRegistrySpec(spec) {
  const at = spec.lastIndexOf('@')
  if (at <= 0)
    fail(`"${spec}" is neither an existing tarball path nor <name>@<version>`)
  const name = spec.slice(0, at)
  const version = spec.slice(at + 1)
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))
    fail(`"${version}" is not an exact version: pass <name>@<x.y.z>`)
  return { name, version }
}

function npmViewVersion(name, version) {
  const result = spawnSync('npm', ['view', `${name}@${version}`, 'version'], { encoding: 'utf8' })
  return result.status === 0
    ? result.stdout.trim()
    : ''
}

async function waitForRegistry(name, version, timeoutSeconds, intervalSeconds) {
  const deadline = Date.now() + timeoutSeconds * 1000
  for (let attempt = 1; ; attempt++) {
    const seen = npmViewVersion(name, version)
    if (seen === version) {
      console.log(`registry: ${name}@${version} is available (attempt ${attempt})`)
      return
    }
    if (Date.now() + intervalSeconds * 1000 > deadline)
      fail(`timed out after ${timeoutSeconds}s waiting for ${name}@${version} on the npm registry (last answer: "${seen}")`)
    console.log(`registry: ${name}@${version} not available yet (attempt ${attempt}), retrying in ${intervalSeconds}s`)
    await sleep(intervalSeconds * 1000)
  }
}

function run(cmd, args, cwd, env = {}) {
  return spawnSync(cmd, args, {
    cwd,
    env: {
      ...process.env,
      ...env,
    },
    encoding: 'utf8',
  })
}

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    env: {
      ...process.env,
      ...GIT_ENV,
    },
    encoding: 'utf8',
  }).trim()
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** Text of the CHANGELOG section for `version`, from its heading to the next release heading. */
function changelogSection(changelog, version) {
  const lines = changelog.split('\n')
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const heading = new RegExp(`^#{2,3} \\[?${escaped}\\]?(?:\\(| |$)`)
  const start = lines.findIndex(line => heading.test(line))
  if (start === -1)
    return null
  let end = lines.findIndex((line, i) => i > start && /^#{2,3} \[?\d+\.\d+\.\d+/.test(line))
  if (end === -1)
    end = lines.length
  return lines.slice(start, end).join('\n')
}

async function runCase({ label, installSpec, packageName, expectedInstalledVersion, cliArgs, expectedVersion, keep }) {
  console.log(`\n=== case: ${label} (expect ${expectedVersion}) ===`)
  const root = mkdtempSync(join(tmpdir(), 'cpsv-smoke-'))
  const repo = join(root, 'plugin')
  const mismatches = []
  const check = (what, expected, actual) => {
    const ok = expected === actual
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`)
    if (!ok)
      mismatches.push({ what, expected, actual })
  }

  try {
    const releaseEnv = createFixture(repo)
    const lockBefore = readFileSync(join(repo, 'package-lock.json'), 'utf8')

    const install = run('npm', [
      'install',
      '--no-save',
      '--no-audit',
      '--no-fund',
      '--loglevel=error',
      installSpec,
    ], repo)
    if (install.status !== 0)
      fail(`npm install ${installSpec} failed (exit ${install.status})\n${install.stdout}\n${install.stderr}`)
    const installedPkg = readJson(join(repo, 'node_modules', ...packageName.split('/'), 'package.json'))
    check('installed package version', expectedInstalledVersion, installedPkg.version)
    check('npm install left package-lock.json untouched', lockBefore, readFileSync(join(repo, 'package-lock.json'), 'utf8'))
    check('working tree clean before release', '', git(repo, 'status', '--porcelain'))
    const fixHead = git(repo, 'rev-parse', 'HEAD')

    const bin = join(repo, 'node_modules', '.bin', BIN)
    if (!existsSync(bin))
      fail(`${bin} was not installed`)
    const cli = run(bin, cliArgs, repo, releaseEnv)
    console.log(cli.stdout.replace(/^/gm, '  | '))
    if (cli.stderr)
      console.log(cli.stderr.replace(/^/gm, '  ! '))
    check('CLI exit code', 0, cli.status)

    check('package.json version', expectedVersion, readJson(join(repo, 'package.json')).version)
    const lock = readJson(join(repo, 'package-lock.json'))
    check('package-lock.json version', expectedVersion, lock.version)
    check('package-lock.json packages[""].version', expectedVersion, lock.packages?.['']?.version)

    const swift = readFileSync(join(repo, 'ios/Sources/SmokePlugin/SmokePlugin.swift'), 'utf8')
    check('Swift pluginVersion', `private let pluginVersion: String = "${expectedVersion}"`, swift.match(/private let pluginVersion: String = "[^"]*"/)?.[0])
    const java = readFileSync(join(repo, 'android/src/main/java/app/capgo/smoke/SmokePlugin.java'), 'utf8')
    check('Java pluginVersion', `private final String pluginVersion = "${expectedVersion}";`, java.match(/private final String pluginVersion = "[^"]*";/)?.[0])

    const changelogPath = join(repo, 'CHANGELOG.md')
    const changelog = existsSync(changelogPath)
      ? readFileSync(changelogPath, 'utf8')
      : ''
    const section = changelogSection(changelog, expectedVersion)
    check(`CHANGELOG.md has a ${expectedVersion} entry`, true, section !== null)
    check('CHANGELOG entry lists the feat commit', true, Boolean(section?.includes(FIXTURE_COMMITS.feat)))
    check('CHANGELOG entry lists the fix commit', true, Boolean(section?.includes(FIXTURE_COMMITS.fix)))
    check('CHANGELOG entry has a Features section', true, Boolean(section && /^#{3,4} Features/m.test(section)))
    check('CHANGELOG entry has a Bug Fixes section', true, Boolean(section && /^#{3,4} Bug Fixes/m.test(section)))

    const head = git(repo, 'rev-parse', 'HEAD')
    const subject = git(repo, 'log', '-1', '--format=%s')
    check('release commit subject starts with', `chore(release): ${expectedVersion}`, subject.slice(0, `chore(release): ${expectedVersion}`.length))
    check('release commit parent is the last fixture commit', fixHead, git(repo, 'rev-parse', 'HEAD^'))
    check(`tag ${expectedVersion} exists`, expectedVersion, git(repo, 'tag', '--list', expectedVersion))
    const tagTarget = git(repo, 'tag', '--list', expectedVersion)
      ? git(repo, 'rev-list', '-n', '1', expectedVersion)
      : '(missing)'
    check(`tag ${expectedVersion} points at the release commit`, head, tagTarget)
    check('release commit contains the bumped files', [
      'CHANGELOG.md',
      'android/src/main/java/app/capgo/smoke/SmokePlugin.java',
      'ios/Sources/SmokePlugin/SmokePlugin.swift',
      'package-lock.json',
      'package.json',
    ].join('\n'), git(repo, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort().join('\n'))
    check('working tree clean after release', '', git(repo, 'status', '--porcelain'))
  }
  finally {
    if (keep)
      console.log(`  kept ${root}`)
    else
      rmSync(root, { recursive: true, force: true })
  }

  if (mismatches.length > 0) {
    console.error(`\n${'!'.repeat(72)}\nSMOKE TEST MISMATCHES in case "${label}"`)
    for (const { what, expected, actual } of mismatches) {
      console.error(`\n--- ${what}`)
      console.error(`  expected: ${JSON.stringify(expected)}`)
      console.error(`  actual:   ${JSON.stringify(actual)}`)
    }
    fail(`${mismatches.length} check(s) failed in case "${label}"`)
  }
  console.log(`=== case ${label}: passed ===`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  let installSpec, packageName, expectedInstalledVersion

  const asPath = resolve(options.spec)
  if (existsSync(asPath)) {
    installSpec = asPath
    const pkg = JSON.parse(execFileSync('tar', ['-xOzf', asPath, 'package/package.json'], { encoding: 'utf8' }))
    packageName = pkg.name
    expectedInstalledVersion = pkg.version
    console.log(`tarball: ${asPath} (${pkg.name}@${pkg.version})`)
  }
  else {
    const { name, version } = parseRegistrySpec(options.spec)
    await waitForRegistry(name, version, options.waitTimeout, options.pollInterval)
    installSpec = `${name}@${version}`
    packageName = name
    expectedInstalledVersion = version
  }

  const common = {
    installSpec,
    packageName,
    expectedInstalledVersion,
    keep: options.keep,
  }
  await runCase({
    ...common,
    label: 'release',
    cliArgs: [],
    expectedVersion: '1.1.0',
  })
  if (options.prerelease) {
    await runCase({
      ...common,
      label: 'prerelease alpha',
      cliArgs: ['--prerelease', 'alpha'],
      expectedVersion: '1.1.0-alpha.0',
    })
  }
  console.log(`\nSMOKE TEST PASSED for ${installSpec}`)
}

main().catch(error => report(error instanceof SmokeFailure
  ? error.message
  : (error?.stack || String(error))))
