import {expect, test} from 'bun:test'
import {join} from 'node:path'

const helper = join(import.meta.dir, '../../helpers/depot-cargo-integration.ts')
test('depottake submits equal stacks in stack-id order', async () => {
    const proc = Bun.spawn(['bun', helper, 'ties'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})
test('depotstore rejects a differently typed acting entity', async () => {
    const proc = Bun.spawn(['bun', helper, 'store-wrong-actor'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).not.toBe(0)
    expect(stderr).toContain('not a Ship')
})
test('depotstore mixed inputs keep projected literals separate from held selectors', async () => {
    const proc = Bun.spawn(['bun', helper, 'store-mixed'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})
for (const mode of ['take-wrong', 'store-wrong']) {
    test(`Depot ${mode} rejects a non-Depot target`, async () => {
        const proc = Bun.spawn(['bun', helper, mode], {stdout: 'pipe', stderr: 'pipe'})
        const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
        expect(code).not.toBe(0)
        expect(stderr).toContain('not a Depot')
    })
}
test('depotstore settles completed cargo before using a selector', async () => {
    const proc = Bun.spawn(['bun', helper, 'store-completed'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})
for (const mode of [
    'take',
    'store',
    'collision',
    'landed',
    'take-many',
    'skipped',
    'pool',
    'reorder',
]) {
    test(`Depot ${mode} builds concrete actions without network access`, async () => {
        const proc = Bun.spawn(['bun', helper, mode], {stdout: 'pipe', stderr: 'pipe'})
        const [stdout, stderr, code] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
            proc.exited,
        ])
        expect({code, stdout, stderr}).toEqual({code: 0, stdout: '', stderr: ''})
    })
}

test('invalid plain refs are rejected before reading the source', async () => {
    const proc = Bun.spawn(['bun', helper, 'invalid'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).not.toBe(0)
    expect(stderr).toContain('cargo stack-id')
    expect(stderr).not.toContain('source read before validation')
})

test('multiple actions refuse auto shuttle selection before building an action', async () => {
    const proc = Bun.spawn(['bun', helper, 'auto'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).not.toBe(0)
    expect(stderr).toContain('explicit --shuttled-by')
})

test('selectors refuse when the shared pool runs short before transacting', async () => {
    const proc = Bun.spawn(['bun', helper, 'short'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).not.toBe(0)
    expect(stderr).toContain('1 available, requested 2')
})

test('unknown selector stats are rejected by depottake', async () => {
    const proc = Bun.spawn(['bun', helper, 'unknown'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).not.toBe(0)
    expect(stderr).toMatch(/unknown stat madeup.*STR/i)
})

test('repeated literal inputs are refused', async () => {
    const proc = Bun.spawn(['bun', helper, 'duplicate'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).not.toBe(0)
    expect(stderr).toContain('listed twice')
})

test('depotstore shortfall names the acting ship', async () => {
    const proc = Bun.spawn(['bun', helper, 'store-short'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).not.toBe(0)
    expect(stderr).toContain('Ship 7: item 301, 10 available, requested 20.')
})
