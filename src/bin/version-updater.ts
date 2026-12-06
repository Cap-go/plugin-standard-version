// Native plugin version strings rewritten on every release.
// Each pattern captures the text before the version, the version, and the closing quote,
// so the source keeps its exact form and only the version changes.
// A quote that opens a triple-quoted raw string is never matched, and the literal must be the whole
// value, so computed values stay untouched.
const NAME = '(?:pluginVersion|PLUGIN_VERSION)'

// Java: the statement must end right after the literal (a trailing comment may follow the `;`).
const END_JAVA = '(?=\\s*;)'
// Swift and Kotlin: inline `/* */` comments are skipped, then the literal must end the expression: `;`, `}`,
// a `//` comment or the end of the line, and the next line must not continue it with an operator (`+ x`, `.trim()`).
const CONTINUES = '[ \\t]*(?:[-+*%&|^.?:<>=]|/(?![/*]))'
const END_LINE = `(?=(?:[ \\t]|/\\*[^\\n]*?\\*/)*(?:[;}]|(?://[^\\n]*)?(?:\\r?\\n(?!${CONTINUES})|$)))`

const OPEN = '"(?!"")'
// Escape sequences belong to the literal, so an escaped quote never ends it early. A literal with
// string interpolation (Kotlin `$x` or `${x}`, Swift `\(x)`) is computed, so it never matches.
const VALUE = '((?:\\\\[^(]|[^"\\\\$])*)'

export const VERSION_PATTERNS: RegExp[] = [
  // Swift constant: private let pluginVersion: String = "1.2.3", static let PLUGIN_VERSION = "1.2.3"
  new RegExp(`((?:(?:public|private|fileprivate|internal|static)\\s+)*let\\s+${NAME}\\s*(?::\\s*String\\s*)?=\\s*${OPEN})${VALUE}("${END_LINE})`, 'g'),
  // Java constant: private final String pluginVersion = "1.2.3"; public static final String PLUGIN_VERSION = "1.2.3";
  new RegExp(`((?:(?:public|private|protected|static|final)\\s+)*String\\s+${NAME}\\s*=\\s*${OPEN})${VALUE}("${END_JAVA})`, 'g'),
  // Kotlin constant: private val pluginVersion = "1.2.3", private const val PLUGIN_VERSION: String = "1.2.3"
  new RegExp(`((?:(?:public|private|protected|internal|const)\\s+)*val\\s+${NAME}\\s*(?::\\s*String\\s*)?=\\s*${OPEN})${VALUE}("${END_LINE})`, 'g'),
  // Swift function: func getPluginVersion() -> String { return "1.2.3" }
  new RegExp(`(func\\s+getPluginVersion\\(\\)\\s*->\\s*String\\s*\\{\\s*(?:return\\s+)?${OPEN})${VALUE}("${END_LINE})`, 'g'),
  // Java method: String getPluginVersion() { return "1.2.3"; }
  new RegExp(`(String\\s+getPluginVersion\\(\\)\\s*\\{\\s*return\\s+${OPEN})${VALUE}("${END_JAVA})`, 'g'),
  // Kotlin function: fun getPluginVersion(): String = "1.2.3" or { return "1.2.3" }
  new RegExp(`(fun\\s+getPluginVersion\\(\\)\\s*(?::\\s*String\\s*)?(?:=\\s*|\\{\\s*return\\s+)${OPEN})${VALUE}("${END_LINE})`, 'g'),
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
