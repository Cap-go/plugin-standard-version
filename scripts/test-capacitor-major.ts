import assert from 'node:assert/strict'
import process from 'node:process'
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
const predict = (v: string | null) => async () => v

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
    predictVersion: predict('10.0.0'),
  })
  assert.equal(breaking.releaseAs, 'minor')
  assert.ok(breaking.warning)
  // Prerelease: a premajor also becomes a minor.
  assert.equal((await decideRelease({
    currentVersion: '9.1.0-alpha.0',
    capacitorMajor: 9,
    predictVersion: predict('10.0.0-alpha.0'),
  })).releaseAs, 'minor')
  // Feat, fix, prerelease continuation or nothing to release: keep the recommendation.
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    predictVersion: predict('9.1.0'),
  }), {})
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    predictVersion: predict('9.0.3'),
  }), {})
  assert.deepEqual(await decideRelease({
    currentVersion: '9.1.0-alpha.0',
    capacitorMajor: 9,
    predictVersion: predict('9.1.0-alpha.1'),
  }), {})
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    predictVersion: predict(null),
  }), {})

  // Explicit --release-as: kept when it respects the rule, rejected otherwise.
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: 'minor',
    predictVersion: never,
  }), { releaseAs: 'minor' })
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: 'patch',
    predictVersion: never,
  }), { releaseAs: 'patch' })
  assert.deepEqual(await decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: '9.3.0',
    predictVersion: never,
  }), { releaseAs: '9.3.0' })
  await assert.rejects(decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: 'major',
    predictVersion: never,
  }), /would release major 10/)
  await assert.rejects(decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: '10.0.0',
    predictVersion: never,
  }), /would release major 10/)
  assert.deepEqual(await decideRelease({
    currentVersion: '8.4.1',
    capacitorMajor: 9,
    releaseAs: 'major',
    predictVersion: never,
  }), { releaseAs: 'major' })
  assert.deepEqual(await decideRelease({
    currentVersion: '8.4.1',
    capacitorMajor: 9,
    releaseAs: '9.0.0-alpha.0',
    predictVersion: never,
  }), { releaseAs: '9.0.0-alpha.0' })
  await assert.rejects(decideRelease({
    currentVersion: '8.4.1',
    capacitorMajor: 9,
    releaseAs: 'minor',
    predictVersion: never,
  }), /would release major 8/)
  await assert.rejects(decideRelease({
    currentVersion: '7.0.0',
    capacitorMajor: 9,
    releaseAs: 'major',
    predictVersion: never,
  }), /would release major 8/)
  await assert.rejects(decideRelease({
    currentVersion: '9.0.2',
    capacitorMajor: 9,
    releaseAs: 'banana',
    predictVersion: never,
  }), /must be major, minor, patch/)

  console.log('capacitor major tests passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
