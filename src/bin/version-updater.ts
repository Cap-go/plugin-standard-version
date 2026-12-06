// Native plugin version strings rewritten on every release.
// Each pattern captures the text before the version, the version, and the closing quote,
// so the source keeps its exact form and only the version changes.
// A quote that opens a triple-quoted raw string is never matched, and the literal must be the whole
// value (followed only by `;`, `}` or the end of the line), so computed values stay untouched.
const NAME = '(?:pluginVersion|PLUGIN_VERSION)'

export const VERSION_PATTERNS: RegExp[] = [
  // Swift constant: private let pluginVersion: String = "1.2.3", static let PLUGIN_VERSION = "1.2.3"
  new RegExp(`((?:(?:public|private|fileprivate|internal|static)\\s+)*let\\s+${NAME}\\s*(?::\\s*String\\s*)?=\\s*"(?!""))([^"]*)("(?=\\s*(?:[;}\\n]|$)))`, 'g'),
  // Java constant: private final String pluginVersion = "1.2.3"; public static final String PLUGIN_VERSION = "1.2.3";
  new RegExp(`((?:(?:public|private|protected|static|final)\\s+)*String\\s+${NAME}\\s*=\\s*"(?!""))([^"]*)("(?=\\s*(?:[;}\\n]|$)))`, 'g'),
  // Kotlin constant: private val pluginVersion = "1.2.3", private const val PLUGIN_VERSION: String = "1.2.3"
  new RegExp(`((?:(?:public|private|protected|internal|const)\\s+)*val\\s+${NAME}\\s*(?::\\s*String\\s*)?=\\s*"(?!""))([^"]*)("(?=\\s*(?:[;}\\n]|$)))`, 'g'),
  // Swift function: func getPluginVersion() -> String { return "1.2.3" }
  /(func\s+getPluginVersion\(\)\s*->\s*String\s*\{\s*(?:return\s+)?"(?!""))([^"]*)("(?=\s*(?:[;}\n]|$)))/g,
  // Java method: String getPluginVersion() { return "1.2.3"; }
  /(String\s+getPluginVersion\(\)\s*\{\s*return\s+"(?!""))([^"]*)("(?=\s*(?:[;}\n]|$)))/g,
  // Kotlin function: fun getPluginVersion(): String = "1.2.3" or { return "1.2.3" }
  /(fun\s+getPluginVersion\(\)\s*(?::\s*String\s*)?(?:=\s*|\{\s*return\s+)"(?!""))([^"]*)("(?=\s*(?:[;}\n]|$)))/g,
]

export function hasVersionDeclaration(contents: string): boolean {
  return VERSION_PATTERNS.some(pattern => new RegExp(pattern.source).test(contents))
}

export function readVersion(contents: string): string | null {
  for (const pattern of VERSION_PATTERNS) {
    const match = new RegExp(pattern.source).exec(contents)
    if (match)
      return match[2]
  }
  return null
}

export function writeVersion(contents: string, version: string): string {
  return VERSION_PATTERNS.reduce(
    (text, pattern) => text.replace(pattern, (_all, before: string, _old: string, after: string) => `${before}${version}${after}`),
    contents,
  )
}
