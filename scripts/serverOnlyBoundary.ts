/**
 * Static guard for the server-only boundary: it walks the import graph of every `'use client'`
 * module and reports what a browser bundle must never reach.
 *
 * The walk is static, so it runs in unit tests without a build. Specifiers are resolved by the
 * TypeScript compiler itself (`ts.resolveModuleName` with the options of the tree's
 * `tsconfig.json`), so `paths` aliases, `index` files, `.js` to `.ts` and every extension
 * TypeScript knows behave exactly as in the build. A non-bare specifier that does not resolve is
 * reported instead of skipped, and so is a dynamic `import()` whose argument is not a literal: a
 * guard that stays silent about what it cannot see cannot be trusted.
 *
 * `'use server'` modules are boundaries too: a client only gets a reference to a Server Action,
 * never the imports behind it, so the walk stops at such a module.
 */

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

/** Directive that marks a module as a client entry. */
const CLIENT_DIRECTIVE = 'use client'

/** Directive that marks a module as a Server Actions module; the walk stops at its imports. */
const SERVER_DIRECTIVE = 'use server'

/** Directories the walk never enters: they hold no application module. */
const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.next',
  '.git',
  '.vercel',
  '.lighthouseci',
  'coverage',
  'docs',
  'e2e',
  'playwright-report',
  'public',
  'test-results',
])

/** Extensions the walk parses. */
const TYPESCRIPT_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts']

/** Non-code assets a bundler handles itself; TypeScript does not resolve them and neither does the guard. */
const ASSET_EXTENSION_PATTERN =
  /\.(css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp4|webm|ogg|mp3|wav|pdf|zip)$/i

/** One server-only rule keyed on a repository-relative path. */
type PathRule = {
  /** Why the module must stay out of the client graph; shown in the failure report. */
  readonly reason: string
  /** Tests a repository-relative, POSIX-separated module path. */
  readonly matches: (relativePath: string) => boolean
}

/** One server-only rule keyed on a bare import specifier. */
type BareRule = {
  /** Why the package must stay out of the client graph; shown in the failure report. */
  readonly reason: string
  /** Tests a bare import specifier, subpath imports included. */
  readonly matches: (specifier: string) => boolean
}

/**
 * Modules a client entry must never reach.
 *
 * `schemas/*Limits.ts` are absent on purpose: they hold the Zod-free bounds and guards the client
 * may import. `lib/assistant/intent.ts` is absent too: it only dispatches `window` events and is
 * shared with the call-to-action components.
 */
const PATH_RULES: readonly PathRule[] = [
  {
    reason: 'Zod schemas stay out of the browser bundle: only `schemas/*Limits.ts` is shared',
    matches: (relativePath) =>
      /^schemas\/[^/]+\.ts$/.test(relativePath) &&
      !relativePath.endsWith('Limits.ts') &&
      !relativePath.endsWith('.test.ts'),
  },
  {
    reason: 'the Baserow client holds the API token',
    matches: (relativePath) => relativePath.startsWith('lib/baserow/'),
  },
  {
    reason: 'the environment validator reads `process.env` and secrets',
    matches: (relativePath) => relativePath.startsWith('lib/env/'),
  },
  {
    reason: 'the booking manage token uses `node:crypto` and a server secret',
    matches: (relativePath) => relativePath === 'lib/booking/manageToken.ts',
  },
  {
    reason: 'the booking event builder reads the server environment',
    matches: (relativePath) => relativePath === 'lib/booking/event.ts',
  },
  {
    reason: 'the Google client authenticates server-side',
    matches: (relativePath) => relativePath.startsWith('lib/google/'),
  },
  {
    reason: 'the assistant chain holds the system prompt, the model client and the server bundle',
    matches: (relativePath) => relativePath.startsWith('lib/assistant/') && relativePath !== 'lib/assistant/intent.ts',
  },
  {
    reason: 'the Upstash client holds the store credentials',
    matches: (relativePath) => relativePath.startsWith('lib/upstash/'),
  },
  {
    reason: 'email rendering is server-only',
    matches: (relativePath) => relativePath.startsWith('lib/email/'),
  },
  {
    reason: 'the rate limiter reads Upstash and the client-IP HMAC secret',
    matches: (relativePath) => relativePath === 'lib/security/rateLimit.ts',
  },
  {
    reason: 'the security headers hash the inline theme script with `node:crypto`',
    matches: (relativePath) => relativePath === 'lib/security/securityHeaders.ts',
  },
  {
    reason: 'the Altcha challenge uses `node:crypto` and the server environment',
    matches: (relativePath) => relativePath === 'lib/contact/altcha.ts',
  },
]

/**
 * Bare imports a client must never reach, whatever file they appear in.
 *
 * `zod` and `altcha-lib` are the two runtime dependencies the Route Handlers run alone: the
 * client uses the `altcha` widget package instead. `node:*` covers every Node built-in.
 */
const BARE_RULES: readonly BareRule[] = [
  {
    reason: 'Zod must stay out of the browser bundle',
    matches: (specifier) => specifier === 'zod' || specifier.startsWith('zod/'),
  },
  {
    reason: '`node:` built-ins cannot run in the browser',
    matches: (specifier) => specifier.startsWith('node:'),
  },
  {
    reason: 'the Altcha challenge library is server-only',
    matches: (specifier) => specifier === 'altcha-lib' || specifier.startsWith('altcha-lib/'),
  },
]

/** One import chain from a client entry to a module that must stay on the server. */
export type ServerOnlyLeak = {
  /** Client entry first, then each importing module; the last item is a path or a bare specifier. */
  readonly chain: readonly string[]
  /** Why the last item must stay on the server. */
  readonly reason: string
}

/** A non-bare import a client graph contains but the compiler cannot resolve. */
export type UnresolvedImport = {
  /** Repository-relative path of the module holding the import. */
  readonly importer: string
  /** The specifier that does not resolve. */
  readonly specifier: string
}

/** A dynamic `import()` whose argument is not a string literal, so the guard cannot follow it. */
export type OpaqueDynamicImport = {
  /** Repository-relative path of the module holding the call. */
  readonly importer: string
  /** Source text of the non-literal argument. */
  readonly expression: string
}

/** Everything one walk reports. All three lists must be empty for the boundary to hold. */
export type ServerOnlyBoundaryReport = {
  /** Import chains reaching a server-only path or bare package. */
  readonly leaks: readonly ServerOnlyLeak[]
  /** Non-bare specifiers the compiler could not resolve; each one can hide a leak behind it. */
  readonly unresolvedImports: readonly UnresolvedImport[]
  /** Dynamic imports the guard cannot follow; each one can hide a leak behind it. */
  readonly opaqueDynamicImports: readonly OpaqueDynamicImport[]
}

/** Renders one leak as a single line, for assertion messages. */
export const describeLeak = (leak: ServerOnlyLeak): string => `${leak.chain.join(' -> ')} (${leak.reason})`

const toRelativePosix = (rootDir: string, filePath: string): string =>
  path.relative(rootDir, filePath).split(path.sep).join('/')

const parseSourceFile = (filePath: string): ts.SourceFile =>
  ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, false)

const listTypescriptFiles = (rootDir: string): string[] => {
  const files: string[] = []
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name)) visit(entryPath)
      } else if (TYPESCRIPT_EXTENSIONS.some((extension) => entry.name.endsWith(extension))) {
        files.push(entryPath)
      }
    }
  }
  visit(rootDir)
  return files
}

/** @returns True when the module's first statement is the given directive. */
const startsWithDirective = (sourceFile: ts.SourceFile, directive: string): boolean => {
  const [firstStatement] = sourceFile.statements
  return (
    firstStatement !== undefined &&
    ts.isExpressionStatement(firstStatement) &&
    ts.isStringLiteral(firstStatement.expression) &&
    firstStatement.expression.text === directive
  )
}

const isClientSource = (sourceFile: ts.SourceFile): boolean => startsWithDirective(sourceFile, CLIENT_DIRECTIVE)

const isServerSource = (sourceFile: ts.SourceFile): boolean => startsWithDirective(sourceFile, SERVER_DIRECTIVE)

const isSpecifierLiteral = (
  expression: ts.Expression,
): expression is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
  ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)

const moduleSpecifierOf = (node: ts.ImportDeclaration | ts.ExportDeclaration): string | null => {
  if (ts.isImportDeclaration(node)) {
    return isSpecifierLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null
  }
  return node.moduleSpecifier !== undefined && isSpecifierLiteral(node.moduleSpecifier)
    ? node.moduleSpecifier.text
    : null
}

const importsRuntimeValues = (clause: ts.ImportClause): boolean => {
  // `phaseModifier` requires TypeScript 5.9 or later: it replaced the deprecated `isTypeOnly` flag.
  if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return false
  if (clause.name !== undefined) return true
  const bindings = clause.namedBindings
  if (bindings === undefined) return false
  if (ts.isNamespaceImport(bindings)) return true
  return bindings.elements.some((specifier) => !specifier.isTypeOnly)
}

const exportsRuntimeValues = (node: ts.ExportDeclaration): boolean => {
  if (node.isTypeOnly) return false
  const clause = node.exportClause
  if (clause === undefined) return true
  if (ts.isNamespaceExport(clause)) return true
  return clause.elements.some((specifier) => !specifier.isTypeOnly)
}

const isDynamicImportCall = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword

/** One module reference a file exposes: a specifier to follow, or a dynamic import that cannot be followed. */
type ModuleReference =
  | { readonly kind: 'specifier'; readonly specifier: string }
  | { readonly kind: 'opaque-dynamic'; readonly expression: string }

/** The walker's node type guards narrow the node before this is called, so the parameter is typed as CallExpression. */
const dynamicImportReferenceOf = (node: ts.CallExpression, sourceFile: ts.SourceFile): ModuleReference | null => {
  const [argument] = node.arguments
  if (argument === undefined) return null
  if (isSpecifierLiteral(argument)) return { kind: 'specifier', specifier: argument.text }
  return { kind: 'opaque-dynamic', expression: argument.getText(sourceFile) }
}

const moduleReferencesOf = (sourceFile: ts.SourceFile): ModuleReference[] => {
  const references: ModuleReference[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const specifier = moduleSpecifierOf(node)
      if (specifier !== null && (node.importClause === undefined || importsRuntimeValues(node.importClause))) {
        references.push({ kind: 'specifier', specifier })
      }
    } else if (ts.isExportDeclaration(node)) {
      const specifier = moduleSpecifierOf(node)
      if (specifier !== null && exportsRuntimeValues(node)) references.push({ kind: 'specifier', specifier })
    } else if (isDynamicImportCall(node)) {
      const reference = dynamicImportReferenceOf(node, sourceFile)
      if (reference !== null) references.push(reference)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return references
}

const pathRuleReasonFor = (relativePath: string): string | null => {
  for (const rule of PATH_RULES) {
    if (rule.matches(relativePath)) return rule.reason
  }
  return null
}

const bareRuleReasonFor = (specifier: string): string | null => {
  for (const rule of BARE_RULES) {
    if (rule.matches(specifier)) return rule.reason
  }
  return null
}

const matchesPathAlias = (specifier: string, paths: ts.MapLike<string[]> | undefined): boolean => {
  if (paths === undefined) return false
  for (const pattern of Object.keys(paths)) {
    if (pattern.endsWith('*')) {
      if (specifier.startsWith(pattern.slice(0, -1))) return true
    } else if (specifier === pattern) {
      return true
    }
  }
  return false
}

/** A bare specifier is an external package or Node built-in: paths aliases and relative paths are not bare. */
const isBareSpecifier = (specifier: string, compilerOptions: ts.CompilerOptions): boolean =>
  !specifier.startsWith('.') && !specifier.startsWith('/') && !matchesPathAlias(specifier, compilerOptions.paths)

/** Assets are handled by the bundler and never resolve through TypeScript; they cannot hold imports. */
const isAssetSpecifier = (specifier: string): boolean => ASSET_EXTENSION_PATTERN.test(specifier)

/**
 * Loads the compiler options of a tree, so specifiers resolve exactly as the build resolves them.
 *
 * @param rootDir Root holding the `tsconfig.json` to read.
 * @returns The parsed options, `paths` aliases included.
 */
const loadCompilerOptions = (rootDir: string): ts.CompilerOptions => {
  const configFile = ts.readConfigFile(path.join(rootDir, 'tsconfig.json'), ts.sys.readFile)
  if (configFile.error !== undefined) {
    throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, ' '))
  }
  return ts.parseJsonConfigFileContent(configFile.config, ts.sys, rootDir).options
}

/**
 * Collects the client entries of a tree.
 *
 * @param rootDir Root the walk starts from; paths are reported relative to it.
 * @returns Paths of the modules whose first statement is `'use client'`.
 */
export const listClientEntries = (rootDir: string): string[] =>
  listTypescriptFiles(rootDir)
    .filter((filePath) => isClientSource(parseSourceFile(filePath)))
    .map((filePath) => toRelativePosix(rootDir, filePath))

/**
 * Walks the import graph that starts at every client entry of a tree.
 *
 * Breadth-first, so each leak chain reported is the shortest one through the graph, and a module
 * reached more than once appears under its first parent only. Non-bare specifiers are resolved
 * with the compiler options of the tree; a non-bare specifier that does not resolve is reported,
 * never skipped, and a dynamic `import()` with a non-literal argument is reported too.
 *
 * @param rootDir Repository root the paths are resolved and reported from.
 * @returns Leaks and the items the walk could not follow; all lists empty when the boundary holds.
 */
export const inspectServerOnlyBoundary = (rootDir: string): ServerOnlyBoundaryReport => {
  const compilerOptions = loadCompilerOptions(rootDir)
  const parsedFiles = new Map<string, ts.SourceFile>()
  const parse = (filePath: string): ts.SourceFile => {
    const cached = parsedFiles.get(filePath)
    if (cached !== undefined) return cached
    const parsed = parseSourceFile(filePath)
    parsedFiles.set(filePath, parsed)
    return parsed
  }

  const parentOf = new Map<string, string | null>()
  const queue: string[] = []
  for (const filePath of listTypescriptFiles(rootDir)) {
    if (isClientSource(parse(filePath))) {
      parentOf.set(filePath, null)
      queue.push(filePath)
    }
  }

  const chainTo = (filePath: string): string[] => {
    const chain = [toRelativePosix(rootDir, filePath)]
    let parent = parentOf.get(filePath)
    while (parent !== null && parent !== undefined) {
      chain.unshift(toRelativePosix(rootDir, parent))
      parent = parentOf.get(parent)
    }
    return chain
  }

  const leaks: ServerOnlyLeak[] = []
  const leakKeys = new Set<string>()
  const addLeak = (chain: readonly string[], reason: string): void => {
    const key = `${chain.join('\u0000')}\u0000${reason}`
    if (leakKeys.has(key)) return
    leakKeys.add(key)
    leaks.push({ chain, reason })
  }
  const unresolvedImports: UnresolvedImport[] = []
  const unresolvedKeys = new Set<string>()
  const opaqueDynamicImports: OpaqueDynamicImport[] = []
  const opaqueKeys = new Set<string>()

  for (let index = 0; index < queue.length; index += 1) {
    const filePath = queue[index]
    if (filePath === undefined) continue
    const sourceFile = parse(filePath)
    if (isServerSource(sourceFile)) continue

    for (const reference of moduleReferencesOf(sourceFile)) {
      if (reference.kind === 'opaque-dynamic') {
        const importer = toRelativePosix(rootDir, filePath)
        const key = `${importer}\u0000${reference.expression}`
        if (!opaqueKeys.has(key)) {
          opaqueKeys.add(key)
          opaqueDynamicImports.push({ importer, expression: reference.expression })
        }
        continue
      }

      const { specifier } = reference
      const bareReason = bareRuleReasonFor(specifier)
      if (bareReason !== null) {
        addLeak([...chainTo(filePath), specifier], bareReason)
        continue
      }
      if (isBareSpecifier(specifier, compilerOptions) || isAssetSpecifier(specifier)) continue

      const resolved = ts.resolveModuleName(specifier, filePath, compilerOptions, ts.sys).resolvedModule
      if (resolved === undefined) {
        const importer = toRelativePosix(rootDir, filePath)
        const key = `${importer}\u0000${specifier}`
        if (!unresolvedKeys.has(key)) {
          unresolvedKeys.add(key)
          unresolvedImports.push({ importer, specifier })
        }
        continue
      }
      if (resolved.isExternalLibraryImport === true) continue

      const resolvedPath = resolved.resolvedFileName
      if (parentOf.has(resolvedPath)) continue
      parentOf.set(resolvedPath, filePath)
      queue.push(resolvedPath)
    }
  }

  for (const filePath of parentOf.keys()) {
    const reason = pathRuleReasonFor(toRelativePosix(rootDir, filePath))
    if (reason !== null) addLeak(chainTo(filePath), reason)
  }

  return { leaks, unresolvedImports, opaqueDynamicImports }
}
