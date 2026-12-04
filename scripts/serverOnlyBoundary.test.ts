import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { describeLeak, inspectServerOnlyBoundary, listClientEntries } from './serverOnlyBoundary'

/** Repository root the real-tree guard starts from. */
const repositoryRoot = fileURLToPath(new URL('..', import.meta.url))

/** tsconfig written into every fixture, mirroring the repository aliases and resolution mode. */
const FIXTURE_TSCONFIG = `{
  "compilerOptions": {
    "baseUrl": ".",
    "module": "esnext",
    "moduleResolution": "bundler",
    "paths": { "@/*": ["./*"], "@components/*": ["./components/*"] }
  }
}
`

const fixtureRoots: string[] = []

/** Joins fixture source rows into a file body. */
const lines = (...rows: string[]): string => `${rows.join('\n')}\n`

/** Writes a fixture tree, plus its tsconfig, under a fresh temporary directory. */
const createFixture = (files: Record<string, string>): string => {
  const root = mkdtempSync(path.join(tmpdir(), 'server-only-boundary-'))
  fixtureRoots.push(root)
  for (const [relativePath, contents] of Object.entries({ 'tsconfig.json': FIXTURE_TSCONFIG, ...files })) {
    const filePath = path.join(root, relativePath)
    mkdirSync(path.dirname(filePath), { recursive: true })
    writeFileSync(filePath, contents)
  }
  return root
}

/** The chain of every leak a fixture reports, in report order. */
const leakChains = (root: string): (readonly string[])[] =>
  inspectServerOnlyBoundary(root).leaks.map((leak) => leak.chain)

afterAll(() => {
  for (const root of fixtureRoots) rmSync(root, { recursive: true, force: true })
})

describe('server-only boundary', () => {
  it('finds the client entries of this repository', () => {
    const entries = listClientEntries(repositoryRoot)
    expect(entries).toContain('components/ui/ThemeToggle/ThemeToggle.tsx')
    expect(entries).toContain('hooks/useHasPaintedOnce.ts')
  })

  it('reports no leak, no unresolved import and no opaque dynamic import in this repository', () => {
    const report = inspectServerOnlyBoundary(repositoryRoot)
    const details = [
      ...report.leaks.map(describeLeak),
      ...report.unresolvedImports.map((item) => `${item.importer} -> ${item.specifier} (unresolved)`),
      ...report.opaqueDynamicImports.map(
        (item) => `${item.importer} -> ${item.expression} (non-literal dynamic import)`,
      ),
    ].join('\n')
    expect(report, `The client graph is not clean:\n${details}`).toEqual({
      leaks: [],
      unresolvedImports: [],
      opaqueDynamicImports: [],
    })
  })
})

describe('server-only boundary walker', () => {
  it('reports a direct @/ alias import', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { helper } from '@/schemas/waitlist'",
        '',
        'export const Client = () => helper',
      ),
      'schemas/waitlist.ts': lines('export const helper = 1'),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'schemas/waitlist.ts']])
  })

  it('reports a relative specifier import', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { helper } from './helper'",
        '',
        'export const Client = () => helper',
      ),
      'components/helper.ts': lines("import { readEnv } from '@/lib/env/env'", '', 'export const helper = readEnv'),
      'lib/env/env.ts': lines('export const readEnv = 1'),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'components/helper.ts', 'lib/env/env.ts']])
  })

  it('reports an @components alias import', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { helper } from '@components/Thing'",
        '',
        'export const Client = () => helper',
      ),
      'components/Thing.ts': lines("import { readEnv } from '@/lib/env/env'", '', 'export const helper = readEnv'),
      'lib/env/env.ts': lines('export const readEnv = 1'),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'components/Thing.ts', 'lib/env/env.ts']])
  })

  it('resolves a directory to its index module', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { helper } from '@/lib/features'",
        '',
        'export const Client = () => helper',
      ),
      'lib/features/index.ts': lines("import { readEnv } from '@/lib/env/env'", '', 'export const helper = readEnv'),
      'lib/env/env.ts': lines('export const readEnv = 1'),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'lib/features/index.ts', 'lib/env/env.ts']])
  })

  it('follows an export star re-export', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { helper } from '@/lib/features/reexport'",
        '',
        'export const Client = () => helper',
      ),
      'lib/features/reexport.ts': lines("export * from '@/schemas/waitlist'"),
      'schemas/waitlist.ts': lines('export const helper = 1'),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'lib/features/reexport.ts', 'schemas/waitlist.ts']])
  })

  it('follows an export named-from re-export', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { helper } from '@/lib/features/reexport'",
        '',
        'export const Client = () => helper',
      ),
      'lib/features/reexport.ts': lines("export { helper } from '@/schemas/waitlist'"),
      'schemas/waitlist.ts': lines('export const helper = 1'),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'lib/features/reexport.ts', 'schemas/waitlist.ts']])
  })

  it('follows a dynamic import inside next/dynamic', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import dynamic from 'next/dynamic'",
        '',
        "export const Client = dynamic(() => import('@/schemas/waitlist'))",
      ),
      'schemas/waitlist.ts': lines('export const helper = 1'),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'schemas/waitlist.ts']])
  })

  it('skips an inline type-only import and the *Limits split', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { type Bounds } from '@/schemas/waitlist'",
        "import { LIMIT } from '@/schemas/waitlistLimits'",
        '',
        'export const Client = (bounds: Bounds) => (bounds === null ? LIMIT : LIMIT)',
      ),
      'schemas/waitlist.ts': lines('export type Bounds = number'),
      'schemas/waitlistLimits.ts': lines('export const LIMIT = 1'),
    })
    const report = inspectServerOnlyBoundary(root)
    expect(report.leaks).toEqual([])
    expect(report.unresolvedImports).toEqual([])
  })

  it('follows a side-effect import', () => {
    const root = createFixture({
      'components/Client.tsx': lines("'use client'", '', "import '@/schemas/waitlist'"),
      'schemas/waitlist.ts': lines('export const helper = 1'),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'schemas/waitlist.ts']])
  })

  it('reports a non-bare specifier that does not resolve', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { helper } from './missing'",
        '',
        'export const Client = () => helper',
      ),
    })
    const report = inspectServerOnlyBoundary(root)
    expect(report.unresolvedImports).toEqual([{ importer: 'components/Client.tsx', specifier: './missing' }])
    expect(report.leaks).toEqual([])
  })

  it('reports a dynamic import with a non-literal argument', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "const target = '@/schemas/waitlist'",
        '',
        'export const load = () => import(target)',
      ),
    })
    const report = inspectServerOnlyBoundary(root)
    expect(report.opaqueDynamicImports).toEqual([{ importer: 'components/Client.tsx', expression: 'target' }])
    expect(report.leaks).toEqual([])
  })

  it('stops at a use server module', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { join } from '@/actions/join'",
        '',
        'export const Client = () => join',
      ),
      'actions/join.ts': lines(
        "'use server'",
        '',
        "import { readEnv } from '@/lib/env/env'",
        '',
        'export const join = readEnv',
      ),
      'lib/env/env.ts': lines('export const readEnv = 1'),
    })
    const report = inspectServerOnlyBoundary(root)
    expect(report.leaks).toEqual([])
    expect(report.unresolvedImports).toEqual([])
  })

  it('reports a bare zod import', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { z } from 'zod'",
        '',
        'export const schema = z.string()',
      ),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'zod']])
  })

  it('reports a bare node: built-in import', () => {
    const root = createFixture({
      'components/Client.tsx': lines(
        "'use client'",
        '',
        "import { createHash } from 'node:crypto'",
        '',
        'export const hash = createHash',
      ),
    })
    expect(leakChains(root)).toEqual([['components/Client.tsx', 'node:crypto']])
  })
})
