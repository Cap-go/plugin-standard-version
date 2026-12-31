// Builds a minimal Capacitor plugin repository for the smoke test and the parity check.
// History: "chore: initial plugin" tagged 1.0.0, then a feat and a fix commit.
// Every commit uses a fixed author, committer and date, so two fixtures built anywhere have the
// same commit hashes.
//
// Usage as a CLI: node scripts/plugin-fixture.mjs <empty-or-missing-dir> [--env]
// With --env it prints `export NAME='value'` lines for the git environment to run the CLI with.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const FIXTURE_NAME = 'capacitor-smoke-plugin'
export const FIXTURE_REPOSITORY = 'https://github.com/example/capacitor-smoke-plugin'
export const FIXTURE_COMMITS = {
  feat: 'add echo method',
  fix: 'handle empty value',
}

// Fixed identity and environment for every git call: the user's global and system git config
// (signing, hooks, default branch, templates) must not leak into the fixture.
export const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Smoke Test',
  GIT_AUTHOR_EMAIL: 'smoke@example.com',
  GIT_COMMITTER_NAME: 'Smoke Test',
  GIT_COMMITTER_EMAIL: 'smoke@example.com',
}

// Date used for the release commit and tag created by the CLI.
export const RELEASE_DATE = '2026-01-04T12:00:00Z'

function swiftSource(version, withEcho) {
  return [
    'import Foundation',
    'import Capacitor',
    '',
    '@objc(SmokePlugin)',
    'public class SmokePlugin: CAPPlugin, CAPBridgedPlugin {',
    `    private let pluginVersion: String = "${version}"`,
    '    public let identifier = "SmokePlugin"',
    '    public let jsName = "Smoke"',
    '',
    '    @objc func getPluginVersion(_ call: CAPPluginCall) {',
    '        call.resolve(["version": self.pluginVersion])',
    '    }',
    ...(withEcho
      ? [
          '',
          '    @objc func echo(_ call: CAPPluginCall) {',
          '        call.resolve(["value": call.getString("value") ?? ""])',
          '    }',
        ]
      : []),
    '}',
    '',
  ].join('\n')
}

function javaSource(version, emptyCheck) {
  return [
    'package app.capgo.smoke;',
    '',
    'import com.getcapacitor.JSObject;',
    'import com.getcapacitor.Plugin;',
    'import com.getcapacitor.PluginCall;',
    'import com.getcapacitor.PluginMethod;',
    'import com.getcapacitor.annotation.CapacitorPlugin;',
    '',
    '@CapacitorPlugin(name = "Smoke")',
    'public class SmokePlugin extends Plugin {',
    '',
    `    private final String pluginVersion = "${version}";`,
    '',
    '    @PluginMethod',
    '    public void echo(PluginCall call) {',
    emptyCheck
      ? '        String value = call.getString("value", "");'
      : '        String value = call.getString("value");',
    '        JSObject ret = new JSObject();',
    '        ret.put("value", value);',
    '        call.resolve(ret);',
    '    }',
    '}',
    '',
  ].join('\n')
}

function write(root, file, contents) {
  const path = join(root, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

/**
 * Creates the fixture repository in `root` (created if missing).
 * Returns the git environment to reuse when running the CLI, with fixed release dates.
 */
export function createFixture(root) {
  mkdirSync(root, { recursive: true })
  let clock = Date.parse('2026-01-01T09:00:00Z')
  const git = (...args) => {
    const date = new Date(clock).toISOString()
    clock += 3_600_000
    return execFileSync('git', args, {
      cwd: root,
      env: {
        ...process.env,
        ...GIT_ENV,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }

  git('init', '-q', '-b', 'main')
  // Local identity as well, so a plain `git` call in the fixture works without the env above.
  git('config', 'user.name', GIT_ENV.GIT_AUTHOR_NAME)
  git('config', 'user.email', GIT_ENV.GIT_AUTHOR_EMAIL)
  git('config', 'commit.gpgsign', 'false')
  git('config', 'tag.gpgsign', 'false')

  const pkg = {
    name: FIXTURE_NAME,
    version: '1.0.0',
    description: 'Throwaway Capacitor plugin used to smoke test capacitor-plugin-standard-version',
    private: true,
    license: 'MIT',
    repository: { type: 'git', url: `git+${FIXTURE_REPOSITORY}.git` },
  }
  write(root, 'package.json', `${JSON.stringify(pkg, null, 2)}\n`)
  const lock = {
    name: FIXTURE_NAME,
    version: '1.0.0',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': { name: FIXTURE_NAME, version: '1.0.0', license: 'MIT' },
    },
  }
  write(root, 'package-lock.json', `${JSON.stringify(lock, null, 2)}\n`)
  write(root, '.gitignore', 'node_modules\n')
  write(root, 'ios/Sources/SmokePlugin/SmokePlugin.swift', swiftSource('1.0.0', false))
  write(root, 'android/build.gradle', [
    'apply plugin: \'com.android.library\'',
    '',
    'android {',
    '    namespace = "app.capgo.smoke"',
    '    compileSdk = 35',
    '}',
    '',
  ].join('\n'))
  write(root, 'android/src/main/java/app/capgo/smoke/SmokePlugin.java', javaSource('1.0.0', false))
  git('add', '-A')
  git('commit', '-q', '-m', 'chore: initial plugin')
  git('tag', '-a', '1.0.0', '-m', '1.0.0')

  write(root, 'ios/Sources/SmokePlugin/SmokePlugin.swift', swiftSource('1.0.0', true))
  git('add', '-A')
  git('commit', '-q', '-m', `feat: ${FIXTURE_COMMITS.feat}`)

  write(root, 'android/src/main/java/app/capgo/smoke/SmokePlugin.java', javaSource('1.0.0', true))
  git('add', '-A')
  git('commit', '-q', '-m', `fix: ${FIXTURE_COMMITS.fix}`)

  return { ...GIT_ENV, GIT_AUTHOR_DATE: RELEASE_DATE, GIT_COMMITTER_DATE: RELEASE_DATE }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2]
  if (!target || target.startsWith('--')) {
    console.error('usage: node scripts/plugin-fixture.mjs <dir> [--env]')
    process.exit(2)
  }
  const env = createFixture(resolve(target))
  if (process.argv.includes('--env')) {
    for (const [name, value] of Object.entries(env))
      console.log(`export ${name}='${value}'`)
  }
}
