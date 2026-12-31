import assert from 'node:assert/strict'
import process from 'node:process'
import semver from 'semver'
import { capacitorMajor, decideRelease, rangeMajor } from '../src/bin/capacitor-major'

// Range parsing: first integer of the range.
assert.equal(rangeMajor('^9.0.0'), 9)
assert.equal(rangeMajor('>=8.0.0'), 8)
assert.equal(rangeMajor('~7.4.1'), 7)
assert.equal(rangeMajor('10.x'), 10)
assert.equal(rangeMajor('latest'), null)

// Lookup order: peerDependencies, else devDependencies, else dependencies.
assert.equal(capacitorMajor({
  peerDependencies: { '@capacitor/core': '>=8.0.0' },
  devDependencies: { '@capacitor/core': '^9.0.0' },
}), 8)
assert.equal(capacitorMajor({
  devDependencies: { '@capacitor/core': '^9.0.0' },
  dependencies: { '@capacitor/core': '^7.0.0' },
}), 9)
assert.equal(capacitorMajor({
  dependencies: { '@capacitor/core': '^7.0.0' },
}), 7)
assert.equal(capacitorMajor({
  dependencies: { other: '^1.0.0' },
}), null)

async function never() {
  throw new Error('predictVersion must not be called')
}
// Without an explicit releaseAs, return the conventional recommendation; with one, apply it like commit-and-tag-version.
function predict(current: string, recommended: string | null, prerelease?: string) {
  return async (releaseAs?: string) => {
    if (releaseAs === undefined)
      return recommended
    if (semver.valid(releaseAs))
      return releaseAs
    const type = prerelease === undefined
      ? releaseAs
      : `pre${releaseAs}`
    return semver.inc(current, type as semver.ReleaseType, prerelease)
  }
}

async function main() {
  // No @capacitor/core: today's behavior, user releaseAs untouched.
  assert.deepEqual(await decideRelease({ currentVersion: '9.0.2', capacitorMajor: null, predictVersion: never }), { releaseAs: undefined })
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: null,
    releaseAs: 'major',
    predictVersion: never,
  }), { releaseAs: 'major' })

  // Major above Capacitor: fail.
  await assert.rejects(decideRelease({ currentVersion: '10.0.0', capacitorMajor: 9, predictVersion: never }), /above the targeted @capacitor\/core major 9/)

  // Major below Capacitor: jump to the Capacitor major.
  const jump = await decideRelease({ currentVersion: '8.4.1', capacitorMajor: 9, predictVersion: never })
  assert.equal(jump.releaseAs, '9.0.0')
  assert.ok(jump.warning)

  // Same major: a breaking change becomes a minor (the capacitor-video-player 9.0.2 -> 10.0.0 case).
  const breaking = await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    predictVersion: predict('9.0.2', '10.0.0'),
  })
  assert.equal(breaking.releaseAs, 'minor')
  assert.ok(breaking.warning)
  // Prerelease: a premajor also becomes a minor.
  assert.equal((await decideRelease({
    currentVersion: '9.1.0-alpha.0',
    capacitorMajor: 9,
    predictVersion: predict('9.1.0-alpha.0', '10.0.0-alpha.0'),
  })).releaseAs, 'minor')
  // Feat, fix, prerelease continuation or nothing to release: keep the recommendation.
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    predictVersion: predict('9.0.2', '9.1.0'),
  }), {})
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    predictVersion: predict('9.0.2', '9.0.3'),
  }), {})
  assert.deepEqual(await decideRelease({
    currentVersion: '9.1.0-alpha.0',
    capacitorMajor: 9,
    predictVersion: predict('9.1.0-alpha.0', '9.1.0-alpha.1'),
  }), {})
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    predictVersion: predict('9.0.2', null),
  }), {})

  // Explicit --release-as: kept when it respects the rule, rejected otherwise.
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: 'minor',
    predictVersion: predict('9.0.2', null),
  }), { releaseAs: 'minor' })
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: 'patch',
    predictVersion: predict('9.0.2', null),
  }), { releaseAs: 'patch' })
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: '9.3.0',
    predictVersion: predict('9.0.2', null),
  }), { releaseAs: '9.3.0' })
  await assert.rejects(decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: 'major',
    predictVersion: predict('9.0.2', null),
  }), /would release 10\./)
  await assert.rejects(decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: '10.0.0',
    predictVersion: predict('9.0.2', null),
  }), /would release 10\./)
  assert.deepEqual(await decideRelease({
    currentVersion: '8.4.1',
    capacitorMajor: 9,
    releaseAs: 'major',
    predictVersion: predict('8.4.1', null),
  }), { releaseAs: 'major' })
  assert.deepEqual(await decideRelease({
    currentVersion: '8.4.1',
    capacitorMajor: 9,
    releaseAs: '9.0.0-alpha.0',
    predictVersion: predict('8.4.1', null),
  }), { releaseAs: '9.0.0-alpha.0' })
  await assert.rejects(decideRelease({
    currentVersion: '8.4.1',
    capacitorMajor: 9,
    releaseAs: 'minor',
    predictVersion: predict('8.4.1', null),
  }), /would release 8\./)
  await assert.rejects(decideRelease({
    currentVersion: '7.0.0',
    capacitorMajor: 9,
    releaseAs: 'major',
    predictVersion: predict('7.0.0', null),
  }), /would release 8\./)
  await assert.rejects(decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: 'banana',
    predictVersion: never,
  }), /must be major, minor, patch/)

  // Keyword --release-as on a prerelease follows semver: 8.0.0-alpha.0 + major is 8.0.0, 9.0.0-alpha.0 + major is 9.0.0.
  await assert.rejects(decideRelease({
    currentVersion: '8.0.0-alpha.0',
    capacitorMajor: 9,
    releaseAs: 'major',
    predictVersion: predict('8.0.0-alpha.0', null),
  }), /would release 8\.0\.0,/)
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.0-alpha.0',
    capacitorMajor: 9,
    releaseAs: 'major',
    predictVersion: predict('9.0.0-alpha.0', null),
  }), { releaseAs: 'major' })
  // With --prerelease, a premajor from 9.1.0-alpha.0 would leave major 9.
  await assert.rejects(decideRelease({
    currentVersion: '9.1.0-alpha.0',
    capacitorMajor: 9,
    releaseAs: 'major',
    predictVersion: predict('9.1.0-alpha.0', null, 'alpha'),
  }), /would release 10\.0\.0-alpha\.0/)

  // --first-release / skip.bump do not write the version: the files must already be aligned.
  await assert.rejects(decideRelease({
    currentVersion: '1.0.0',
    capacitorMajor: 8,
    noFileBump: true,
    predictVersion: never,
  }), /set the version to 8\.x\.y first/)
  await assert.rejects(decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    noFileBump: true,
    releaseAs: '10.0.0',
    predictVersion: never,
  }), /set package.json to 10\.0\.0 first/)
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.0',
    capacitorMajor: 9,
    noFileBump: true,
    predictVersion: async () => '9.0.0',
  }), { releaseAs: undefined })

  await assert.rejects(decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    noFileBump: true,
    releaseAs: '9.3.0',
    predictVersion: never,
  }), /set package.json to 9\.3\.0 first/)
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    noFileBump: true,
    releaseAs: '9.0.2',
    predictVersion: async () => '9.0.2',
  }), { releaseAs: '9.0.2' })
  // skip.bump + --prerelease alpha would tag 9.0.2-alpha.0 while the files stay 9.0.2.
  await assert.rejects(decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    noFileBump: true,
    releaseAs: '9.0.2',
    predictVersion: async () => '9.0.2-alpha.0',
  }), /tagged 9\.0\.2-alpha\.0 while package.json stays 9\.0\.2/)
  // Keywords are case-insensitive, as in commit-and-tag-version.
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: 'Minor',
    predictVersion: predict('9.0.2', null),
  }), { releaseAs: 'minor' })

  console.log('capacitor major tests passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
