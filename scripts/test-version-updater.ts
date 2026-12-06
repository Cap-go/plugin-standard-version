import assert from 'node:assert/strict'
import { hasVersionDeclaration, readVersion, writeVersion } from '../src/bin/version-updater'

const cases: Array<[string, string, string]> = [
  ['swift typed', '    private let pluginVersion: String = "1.0.0"', '    private let pluginVersion: String = "2.0.0"'],
  ['swift untyped', '    private let pluginVersion = "1.0.0"', '    private let pluginVersion = "2.0.0"'],
  ['swift static', '    public static let pluginVersion = "1.0.0"', '    public static let pluginVersion = "2.0.0"'],
  ['swift func', '    @objc public func getPluginVersion() -> String {\n        return "1.0.0"\n    }', '    @objc public func getPluginVersion() -> String {\n        return "2.0.0"\n    }'],
  ['java field', '    private final String pluginVersion = "1.0.0";', '    private final String pluginVersion = "2.0.0";'],
  ['java public field', '    public final String pluginVersion = "1.0.0";', '    public final String pluginVersion = "2.0.0";'],
  ['java constant', '    public static final String PLUGIN_VERSION = "1.0.0";', '    public static final String PLUGIN_VERSION = "2.0.0";'],
  ['java method', '    public String getPluginVersion() {\n        return "1.0.0";\n    }', '    public String getPluginVersion() {\n        return "2.0.0";\n    }'],
  ['kotlin val', '    private val pluginVersion = "1.0.0"', '    private val pluginVersion = "2.0.0"'],
  ['kotlin const', '        private const val PLUGIN_VERSION = "1.0.0"', '        private const val PLUGIN_VERSION = "2.0.0"'],
  ['kotlin typed', '    private val pluginVersion: String = "1.0.0"', '    private val pluginVersion: String = "2.0.0"'],
  ['kotlin expression fun', '    fun getPluginVersion(): String = "1.0.0"', '    fun getPluginVersion(): String = "2.0.0"'],
  ['swift trailing comment', '    private let pluginVersion: String = "1.0.0" // keep in sync', '    private let pluginVersion: String = "2.0.0" // keep in sync'],
  ['kotlin trailing comment', '    private val pluginVersion = "1.0.0" /* release */', '    private val pluginVersion = "2.0.0" /* release */'],
  ['java trailing comment', '    private final String pluginVersion = "1.0.0"; // release', '    private final String pluginVersion = "2.0.0"; // release'],
  ['kotlin comment then end', '    private val pluginVersion = "1.0.0" /* a */ // b', '    private val pluginVersion = "2.0.0" /* a */ // b'],
  ['swift next line comment', '    private let pluginVersion = "1.0.0"\n    // next', '    private let pluginVersion = "2.0.0"\n    // next'],
  ['crlf', '    private let pluginVersion = "1.0.0"\r\n    }', '    private let pluginVersion = "2.0.0"\r\n    }'],
  ['kotlin block fun', '    fun getPluginVersion(): String {\n        return "1.0.0"\n    }', '    fun getPluginVersion(): String {\n        return "2.0.0"\n    }'],
]

for (const [name, before, after] of cases) {
  assert.ok(hasVersionDeclaration(before), `${name}: declaration not detected`)
  assert.equal(readVersion(before), '1.0.0', `${name}: wrong version read`)
  assert.equal(writeVersion(before, '2.0.0'), after, `${name}: wrong rewrite`)
}

// An empty literal is still a declaration and gets the release version.
assert.equal(writeVersion('    private final String pluginVersion = "";', '2.0.0'), '    private final String pluginVersion = "2.0.0";')

// An escaped quote inside the literal is part of the old value and is replaced as a whole.
assert.equal(writeVersion('    public String getPluginVersion() {\n        return "\\"1.0.0\\"";\n    }', '2.0.0'), '    public String getPluginVersion() {\n        return "2.0.0";\n    }')

// Values that are not a literal version must stay untouched.
for (const untouched of [
  '    private final String pluginVersion = BuildConfig.PLUGIN_VERSION;',
  '        ret.put("version", implementation.getPluginVersion());',
  '        call.resolve(["version": self.pluginVersion])',
  '    private let otherVersion: String = "1.0.0"',
  '    private val pluginVersion = """1.0.0"""',
  '    public String getPluginVersion() {\n        return "v" + BuildConfig.VERSION_NAME;\n    }',
  '    private final String pluginVersion = "v" + BuildConfig.VERSION_NAME;',
  '    fun getPluginVersion(): String = "v" + BuildConfig.VERSION_NAME',
  '    let pluginVersion = """\n1.0.0\n"""',
  '    private final String pluginVersion = "1."\n        + BuildConfig.VERSION_NAME;',
  '    public String getPluginVersion() {\n        return "1."\n            + BuildConfig.VERSION_NAME;\n    }',
  '    private let pluginVersion = "1."\n        + suffix',
  '    private val pluginVersion = "1.0.0"\n        .trim()',
  '    private val pluginVersion = "1." /* prefix */ + BuildConfig.VERSION_NAME',
  '    private let pluginVersion = "1." // prefix\n        + suffix',
  // eslint-disable-next-line no-template-curly-in-string -- Kotlin source, not a JS template
  '    private val pluginVersion = "${BuildConfig.VERSION_NAME}"',
  '    private const val PLUGIN_VERSION = "v$VERSION"',
  // eslint-disable-next-line no-template-curly-in-string -- Kotlin source, not a JS template
  '    fun getPluginVersion(): String = "${BuildConfig.VERSION_NAME}"',
  '    private let pluginVersion = "\\(Bundle.main.version)"',
]) {
  assert.equal(hasVersionDeclaration(untouched), false, `matched: ${untouched}`)
  assert.equal(writeVersion(untouched, '2.0.0'), untouched)
}

console.log(`version updater ok (${cases.length} forms)`)
