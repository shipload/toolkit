import {expect, test} from 'bun:test'
import {join} from 'node:path'
const helper = join(import.meta.dir, '../../helpers/wrap-workshop-selectors.ts')
async function run(command: string, variant: string) {
    const proc = Bun.spawn(['bun', helper, command, variant], {stdout: 'pipe', stderr: 'pipe'})
    const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ])
    return {stdout, stderr, code}
}
test('wrap subtracts a queued debit without crediting an earlier queued load', async () => {
    const result = await run('wrap', 'credit-before-debit')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('requested 10 from one stack; 0 available.')
})
test('wrap never counts a queued load toward the held quantity', async () => {
    const result = await run('wrap', 'credit-capped')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('requested 11 from one stack; 0 available.')
})
test('wrap refuses a named nexus with a different entity type before transact', async () => {
    const result = await run('wrap', 'wrong-nexus')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('not a Nexus')
})
for (const variant of ['any', 'best', 'best-needs', 'entity', 'modules', 'reserved', 'projected']) {
    test(`wrap selects one stack: ${variant}`, async () => {
        expect(await run('wrap', variant)).toEqual({stdout: '', stderr: '', code: 0})
    })
}
for (const variant of ['completed', 'entity-zero']) {
    test(`wrap handles ${variant} cargo`, async () => {
        expect(await run('wrap', variant)).toEqual({stdout: '', stderr: '', code: 0})
    })
}
test('wrap refuses when no single stack covers the quantity and names the largest', async () => {
    const result = await run('wrap', 'short')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toMatch(/requested 9 from one stack; largest stack .* has 8/)
})
test('workshop preview resolves ship cargo identities', async () => {
    expect(await run('workshop', 'split')).toEqual({stdout: '', stderr: '', code: 0})
})
test('workshop preview selects stored cargo rather than a completed unresolved delivery', async () => {
    expect(await run('workshop', 'workshop-completed')).toEqual({stdout: '', stderr: '', code: 0})
})
test('workshop preview rejects a named ship of another type', async () => {
    const result = await run('workshop', 'wrong-type')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('not a Ship')
})
test('workshop preview rejects a target of another type', async () => {
    const result = await run('workshop', 'wrong-target')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('not a Workshop')
})
test('wrap rejects a differently typed acting entity', async () => {
    const result = await run('wrap', 'wrong-actor')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('not a Ship')
})

test('wrap best refusal identifies the largest stack rather than the highest stat', async () => {
    const result = await run('wrap', 'best-short')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('largest stack 200 has 8')
})
