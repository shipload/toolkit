import {expect, test} from 'bun:test'
import {join} from 'node:path'
const helper = join(import.meta.dir, '../../helpers/scalar-selectors-integration.ts')
async function run(command: string, variant: string) {
    const proc = Bun.spawn(['bun', helper, command, variant], {stdout: 'pipe', stderr: 'pipe'})
    const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ])
    return {stdout, stderr, code}
}
for (const command of ['load', 'unload', 'blend', 'contribute']) {
    test(`${command} rejects a differently typed acting entity`, async () => {
        const result = await run(command, 'wrong-actor')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toContain('not a Ship')
    })
    test(`${command} submits the selected stacks`, async () => {
        expect(await run(command, 'split')).toEqual({stdout: '', stderr: '', code: 0})
    })
}
test('blend settles a completed delivery before using it', async () => {
    expect(await run('blend', 'completed')).toEqual({stdout: '', stderr: '', code: 0})
})
test('contribute settles a completed delivery before using it', async () => {
    expect(await run('contribute', 'completed')).toEqual({stdout: '', stderr: '', code: 0})
})
for (const command of ['load', 'unload']) {
    test(`${command} rejects a counterpart whose type differs from the named warehouse`, async () => {
        const result = await run(command, 'wrong-type')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toContain('not a Warehouse')
    })
}
test('blend rejects selectors that resolve to one stack', async () => {
    const result = await run('blend', 'single')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('at least two input stacks')
})
test('contribute selectors exclude unknown incoming cargo', async () => {
    const result = await run('contribute', 'unknown')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('8 available, requested 9')
})
test('contribute literal retains unknown incoming fallback', async () => {
    const result = await run('contribute', 'literal-unknown')
    expect(result.code).toBe(0)
    expect(result.stderr).toContain('incoming delivery could not be checked')
})

test('contribute does not select unknown quantity reserved by a literal', async () => {
    const result = await run('contribute', 'mixed-unknown')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('3 available, requested 4')
})
test('blend rejects embedded identities selected from cargo', async () => {
    const result = await run('blend', 'embedded')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('scalar stacks')
})

for (const command of ['load', 'unload', 'blend']) {
    test(`${command} does not select pending task output`, async () => {
        expect(await run(command, 'future')).toEqual({stdout: '', stderr: '', code: 0})
    })
}

test('split load no-loader hint retains the original selector', async () => {
    const other = join(import.meta.dir, '../../helpers/cargo-move-integration.ts')
    const proc = Bun.spawn(['bun', other, 'refused', '', '', 'selector'], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})

for (const variant of ['pool', 'order']) {
    test(`contribute reserves and merges inputs: ${variant}`, async () => {
        expect(await run('contribute', variant)).toEqual({stdout: '', stderr: '', code: 0})
    })
}

for (const command of ['load', 'unload']) {
    test(`${command} filters full identities by modules`, async () => {
        expect(await run(command, 'filter')).toEqual({stdout: '', stderr: '', code: 0})
    })
}

test('split load retry preserves the module filter', async () => {
    const other = join(import.meta.dir, '../../helpers/cargo-move-integration.ts')
    const proc = Bun.spawn(['bun', other, 'refused', '', '', 'selector', 'modules'], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})

test('Depot hint directs a filtered selection to identity verification', async () => {
    const other = join(import.meta.dir, '../../helpers/cargo-move-integration.ts')
    const proc = Bun.spawn(['bun', other, 'depot-refused', '', '', 'selector', 'modules'], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})
test('same-owner Depot refusal does not suggest a packed selector as a depotstore command', async () => {
    const other = join(import.meta.dir, '../../helpers/cargo-move-integration.ts')
    const proc = Bun.spawn(['bun', other, 'depot-refused', '', '', 'packed', '', 'unload'], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})

test('unload Depot hint identifies the ship as the cargo source', async () => {
    const other = join(import.meta.dir, '../../helpers/cargo-move-integration.ts')
    const proc = Bun.spawn(
        ['bun', other, 'depot-refused', '', '', 'selector', 'modules', 'unload'],
        {stdout: 'pipe', stderr: 'pipe'}
    )
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})

test('load subtracts every queued reservation and never credits queued output', async () => {
    const result = await run('load', 'reservation-after-output')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('8 available, requested 16')
})
test('contribute selector excludes a known future output', async () => {
    const result = await run('contribute', 'known-future')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('0 available')
})
test('contribute literal retains known projected output', async () => {
    expect(await run('contribute', 'known-future-literal')).toEqual({
        stdout: '',
        stderr: '',
        code: 0,
    })
})

test('load retry shell-quotes best-stat cargo and the module filter', async () => {
    const other = join(import.meta.dir, '../../helpers/cargo-move-integration.ts')
    const proc = Bun.spawn(['bun', other, 'refused', '', '', 'best', 'modules'], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})

test('contribute mixed inputs keep projected literals separate from held selectors', async () => {
    expect(await run('contribute', 'known-mixed')).toEqual({stdout: '', stderr: '', code: 0})
})
test('blend mixed inputs keep projected literals separate from held selectors', async () => {
    expect(await run('blend', 'known-mixed')).toEqual({stdout: '', stderr: '', code: 0})
})

test('load retry preserves literal cargo hints', async () => {
    const other = join(import.meta.dir, '../../helpers/cargo-move-integration.ts')
    const proc = Bun.spawn(['bun', other, 'refused'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})

test('unload all fallback prints the resolved quantity for a stocked Depot', async () => {
    const other = join(import.meta.dir, '../../helpers/cargo-move-integration.ts')
    const proc = Bun.spawn(['bun', other, 'refused', '', '', 'all', '', 'unload'], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})

for (const selector of ['best', 'packed']) {
    test(`load fallback preserves the selected ${selector} identity`, async () => {
        const other = join(import.meta.dir, '../../helpers/cargo-move-integration.ts')
        const proc = Bun.spawn(['bun', other, 'refused', '', '', selector], {
            stdout: 'pipe',
            stderr: 'pipe',
        })
        const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
        expect({stderr, code}).toEqual({stderr: '', code: 0})
    })
}
