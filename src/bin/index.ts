import { existsSync, readFileSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import standardVersion from 'commit-and-tag-version'
import command from 'commit-and-tag-version/command.js'
import defaults from 'commit-and-tag-version/defaults.js'
import bump from 'commit-and-tag-version/lib/lifecycles/bump.js'
import runLifecycleScript from 'commit-and-tag-version/lib/run-lifecycle-script.js'
import merge from 'merge-deep'
import { capacitorMajor, decideRelease, semverMajor } from './capacitor-major'
import * as versionUpdater from './version-updater'

async function findByExtension(dir: string, ext: string): Promise<string[]> {
  const matchedFiles = []

  const files = await readdir(dir)

  for (const file of files) {
    const fileExt = extname(file)

    if (fileExt === `.${ext}`) {
      const noExt = file.replace(fileExt, '')
      matchedFiles.push(noExt)
    }
  }

  return matchedFiles
}

async function findPathPlugin(): Promise<{ iosPath: string, androidPath: string }> {
  // iOS path
  let iosPath = ''
  const oldIosDir = './ios/Plugin'
  const newIosDir = './ios/Sources'

  if (existsSync(oldIosDir)) {
    const mFiles = await findByExtension(oldIosDir, 'm')
    const swiftFiles = await findByExtension(oldIosDir, 'swift')
    let fileName = ''

    if (mFiles && mFiles[0]) {
      fileName = mFiles[0]
    }
    else if (swiftFiles.length > 0) {
      const pluginFile = swiftFiles.find(file => file.toLowerCase().endsWith('plugin'))
      fileName = pluginFile || swiftFiles[0]
    }

    if (!fileName) {
      throw new Error('No .m or Plugin.swift file found in ios/Plugin, cannot guess your plugin name')
    }

    iosPath = join(oldIosDir, `${fileName}.swift`)
  }
  else if (existsSync(newIosDir)) {
    const pluginDirs = await readdir(newIosDir)
    const pluginDir = pluginDirs.find(dir => dir.toLowerCase().includes('plugin'))
    if (!pluginDir) {
      throw new Error('Plugin directory not found in ios/Sources')
    }
    const fullPluginDir = join(newIosDir, pluginDir)
    const swiftFiles = await findByExtension(fullPluginDir, 'swift')
    if (!swiftFiles || swiftFiles.length === 0) {
      throw new Error(`Swift files not found in ${fullPluginDir}`)
    }
    const pluginFile = swiftFiles.find(file => file.toLowerCase().endsWith('plugin')) || swiftFiles[0]
    iosPath = join(fullPluginDir, `${pluginFile}.swift`)
  }
  else {
    throw new Error('iOS plugin directory not found')
  }

  // Android path
  const fileAndroid = './android/build.gradle'
  const contentsAndroid = readFileSync(fileAndroid, 'utf8')
  // Support both old (namespace "...") and new (namespace = "...") Gradle syntax
  const resultMatchAndroid = contentsAndroid.match(/namespace\s*(?:=\s*)?"(.*)"/g)
  if (!resultMatchAndroid || !resultMatchAndroid[0]) {
    throw new Error('Namespace not found in android/build.gradle, cannot guess your plugin name')
  }
  const resultAndroid
    = resultMatchAndroid && resultMatchAndroid[0]
      ? resultMatchAndroid[0].replace(/namespace\s*(?:=\s*)?"(.*)"/g, '$1')
      : null
  const foldersPath = resultAndroid.split('.').join('/')
  const fileName = iosPath.split('/').pop()?.replace('.swift', '')
  const androidPath = `./android/src/main/java/${foldersPath}/${fileName}.java`

  return { iosPath, androidPath }
}

const NATIVE_SOURCE_DIRS = [
  './ios/Sources',
  './ios/Plugin',
  './android/src/main/java',
  './android/src/main/kotlin',
]
const NATIVE_EXTENSIONS = new Set(['.swift', '.java', '.kt'])

async function listNativeFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir))
    return []
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory())
      files.push(...await listNativeFiles(path))
    else if (NATIVE_EXTENSIONS.has(extname(entry.name)))
      files.push(path)
  }
  return files
}

/** Every native source file that declares `pluginVersion` (Swift, Java or Kotlin), sorted for stable output. */
export async function findVersionFiles(): Promise<string[]> {
  const files: string[] = []
  for (const dir of NATIVE_SOURCE_DIRS) {
    for (const file of await listNativeFiles(dir)) {
      if (versionUpdater.hasVersionDeclaration(readFileSync(file, 'utf8')))
        files.push(file)
    }
  }
  return files.sort()
}

const baseConfig = {
  noVerify: true,
  tagPrefix: '',
  packageFiles: [
    {
      filename: './package.json',
      type: 'json',
    },
  ],
  bumpFiles: [
    {
      filename: './package.json',
      type: 'json',
    },
    {
      filename: './package-lock.json',
      type: 'json',
    },
  ],
}

/**
 * Runs the `prerelease` and `prebump` hooks once, in commit-and-tag-version's order, before the major check,
 * so a version printed by `prebump` is checked like an explicit `--release-as`. They are then removed from
 * the config so commit-and-tag-version does not run them again after the check.
 */
async function runPreBumpHooks(config: any) {
  const scripts = config.scripts
  if (config.skip?.bump || !scripts || (!scripts.prerelease && !scripts.prebump))
    return
  await runLifecycleScript(config, 'prerelease')
  const stdout = await runLifecycleScript(config, 'prebump')
  const printed = typeof stdout === 'string'
    ? stdout.trim().replace(/['"]+/g, '')
    : ''
  if (semverMajor(printed) !== null)
    config.releaseAs = printed
  const { prerelease: _prerelease, prebump: _prebump, ...rest } = scripts
  config.scripts = rest
}

/**
 * A Capgo plugin major always equals its @capacitor/core major: fail when it is above,
 * jump to the Capacitor major when it is below, and turn a breaking-change major bump into a minor.
 */
async function alignMajorWithCapacitor(config: any) {
  // No package.json: commit-and-tag-version falls back to the latest git tag; keep that path unchanged.
  if (!existsSync('./package.json'))
    return
  if (capacitorMajor(JSON.parse(readFileSync('./package.json', 'utf8'))) === null)
    return
  await runPreBumpHooks(config)
  // Hooks may edit package.json: read it again so the check sees what commit-and-tag-version will read.
  const pkg = JSON.parse(readFileSync('./package.json', 'utf8'))
  const cap = capacitorMajor(pkg)
  if (cap === null)
    return
  const decision = await decideRelease({
    currentVersion: pkg.version,
    capacitorMajor: cap,
    releaseAs: config.releaseAs,
    noFileBump: Boolean(config.firstRelease || config.skip?.bump),
    // Dry run of commit-and-tag-version's own bump step: same preset, tags and prerelease handling, no writes, no hooks.
    predictVersion: releaseAs => bump({
      ...defaults,
      ...config,
      releaseAs,
      dryRun: true,
      silent: true,
      scripts: {},
    }, pkg.version),
  })
  if (decision.warning)
    console.warn(`[capacitor-plugin-standard-version] ${decision.warning}`)
  config.releaseAs = decision.releaseAs
}

async function run() {
  try {
    // merge base config with user config
    // Bump every native file that declares pluginVersion; fall back to the guessed main files.
    let nativeFiles = await findVersionFiles()
    if (nativeFiles.length === 0) {
      const { iosPath, androidPath } = await findPathPlugin()
      nativeFiles = [androidPath, iosPath]
    }
    baseConfig.bumpFiles.unshift(...nativeFiles.map(filename => ({ filename, updater: versionUpdater })) as any[])
    const finalConfig = merge(command.argv, baseConfig)
    await alignMajorWithCapacitor(finalConfig)
    await standardVersion(finalConfig)
  }
  catch (error) {
    console.error(error)
    throw error
  }
}

run()
