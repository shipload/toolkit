import {expect, test} from 'bun:test'
import {join} from 'node:path'

const helper = join(import.meta.dir, '../../helpers/depot-cargo-integration.ts')
for (const mode of ['take', 'store', 'collision', 'landed', 'take-many', 'skipped']) {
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
