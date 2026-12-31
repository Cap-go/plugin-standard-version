/**
 * A Capgo plugin's major version always equals the major of the `@capacitor/core` it targets.
 * These helpers compute the release that keeps that rule, whatever the commits recommend.
 */

const RELEASE_TYPES = ['major', 'minor', 'patch']
const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-[\w.-]+)?(?:\+[\w.-]+)?$/

interface PackageJsonLike {
  peerDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  dependencies?: Record<string, string>
}

/** Major of a semver string, or null when it is not a valid version. */
export function semverMajor(version: string | undefined | null): number | null {
  const match = typeof version === 'string'
    ? version.trim().match(SEMVER_RE)
    : null
  return match
    ? Number(match[1])
    : null
}

/** First integer of a range such as `^9.0.0`, `>=8.0.0` or `9.x`, or null when it has none. */
export function rangeMajor(range: string | undefined | null): number | null {
  const match = typeof range === 'string'
    ? range.match(/\d+/)
    : null
  return match
    ? Number(match[0])
    : null
}

/** Capacitor major targeted by a package.json: peerDependencies, else devDependencies, else dependencies. */
export function capacitorMajor(pkg: PackageJsonLike): number | null {
  for (const deps of [pkg.peerDependencies, pkg.devDependencies, pkg.dependencies]) {
    const range = deps?.['@capacitor/core']
    if (range !== undefined)
      return rangeMajor(range)
  }
  return null
}

export interface ReleaseDecisionInput {
  /** Current package.json version. */
  currentVersion: string
  /** Major of the targeted `@capacitor/core`, or null when the package does not depend on it. */
  capacitorMajor: number | null
  /** Explicit `--release-as` given by the user (or printed by a `prebump` script), if any. */
  releaseAs?: string
  /** `--first-release` or `skip.bump`: commit-and-tag-version will not write a new version to the files. */
  noFileBump?: boolean
  /**
   * Version commit-and-tag-version would release with this `releaseAs` (null when it would not release).
   * It must follow commit-and-tag-version's own rules, including prereleases.
   */
  predictVersion: (releaseAs?: string) => Promise<string | null>
}

export interface ReleaseDecision {
  /** Value to pass as `releaseAs`; undefined keeps the conventional recommendation. */
  releaseAs?: string
  /** Message to show the user when the recommendation was overridden. */
  warning?: string
}

export async function decideRelease(input: ReleaseDecisionInput): Promise<ReleaseDecision> {
  const { currentVersion, capacitorMajor: cap, predictVersion } = input
  const raw = input.releaseAs === undefined || input.releaseAs === null || input.releaseAs === ''
    ? undefined
    : String(input.releaseAs)
  // commit-and-tag-version accepts keywords in any case but passes them as-is to semver.inc, which only knows lowercase.
  const explicit = raw !== undefined && RELEASE_TYPES.includes(raw.toLowerCase())
    ? raw.toLowerCase()
    : raw
  if (cap === null)
    return { releaseAs: explicit }

  const current = semverMajor(currentVersion)
  if (current === null)
    throw new Error(`Cannot read the major of package.json version "${currentVersion}"`)

  if (current > cap) {
    throw new Error(
      `package.json version ${currentVersion} has major ${current}, above the targeted @capacitor/core major ${cap}. `
      + `A Capgo plugin major must equal its Capacitor major: set the version back to ${cap}.x.y before releasing.`,
    )
  }

  if (explicit !== undefined && !RELEASE_TYPES.includes(explicit.toLowerCase()) && semverMajor(explicit) === null)
    throw new Error(`--release-as "${explicit}" must be major, minor, patch or a valid version`)

  if (input.noFileBump) {
    // --first-release ignores releaseAs and skip.bump leaves the files untouched: the files must already be aligned.
    if (current !== cap) {
      throw new Error(
        `package.json version ${currentVersion} has major ${current}, but the plugin targets @capacitor/core ${cap} and this release does not bump the files: `
        + `set the version to ${cap}.x.y first.`,
      )
    }
    if (semverMajor(explicit) !== null && explicit.replace(/^v/, '') !== currentVersion) {
      throw new Error(
        `--release-as ${explicit} differs from package.json version ${currentVersion}, but this release does not bump the files: `
        + `set package.json to ${explicit} first.`,
      )
    }
    // The effective version (e.g. skip.bump + --prerelease turns 9.0.2 into 9.0.2-alpha.0) must still match the files.
    const effective = await predictVersion(explicit)
    if (effective !== null && effective !== currentVersion) {
      throw new Error(
        `This release would be tagged ${effective} while package.json stays ${currentVersion} (--first-release or skip.bump): `
        + `set package.json to ${effective} first.`,
      )
    }
    return { releaseAs: explicit }
  }

  if (explicit !== undefined) {
    const predicted = await predictVersion(explicit)
    const predictedMajor = semverMajor(predicted)
    if (predictedMajor !== cap) {
      throw new Error(
        `--release-as (or prebump) ${explicit} would release ${predicted}, but the plugin targets @capacitor/core ${cap}: `
        + `the plugin major must equal the Capacitor major.`,
      )
    }
    return { releaseAs: explicit }
  }

  if (current < cap) {
    return {
      releaseAs: `${cap}.0.0`,
      warning: `@capacitor/core moved to major ${cap}: releasing ${cap}.0.0 to keep the plugin major aligned.`,
    }
  }

  const predicted = await predictVersion()
  const predictedMajor = semverMajor(predicted)
  if (predictedMajor !== null && predictedMajor > cap) {
    return {
      releaseAs: 'minor',
      warning: `A breaking change would bump the plugin to ${predicted}, but the major must stay ${cap} to match @capacitor/core: releasing a minor instead.`,
    }
  }
  return {}
}
