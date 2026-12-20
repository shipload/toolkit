import {expect, test} from 'bun:test'
import {join} from 'node:path'
const helper = join(import.meta.dir, '../../helpers/single-selectors-integration.ts')
const arm = join(import.meta.dir, '../../helpers/arm-integration.ts')
for (const command of ['addmodule', 'rmmodule']) {
    test(`${command} selects a packed target with an eligible slot`, async () => {
        const proc = Bun.spawn(['bun', helper, command, 'eligible-target'], {
            stdout: 'pipe',
            stderr: 'pipe',
        })
        const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
        expect({stderr, code}).toEqual({stderr: '', code: 0})
    })
}
for (const [command, scenario] of [
    ['addmodule', 'incompatible'],
    ['rmmodule', 'no-eligible'],
]) {
    test(`${command} refuses when no packed target has an eligible slot`, async () => {
        const proc = Bun.spawn(['bun', helper, command, scenario], {stdout: 'pipe', stderr: 'pipe'})
        const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
        expect(code).not.toBe(0)
        expect(stderr).toContain('0 available')
    })
}
test('swapmodule refuses when the ship is not idle', async () => {
    const proc = Bun.spawn(['bun', helper, 'swapmodule', 'not-idle'], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).not.toBe(0)
    expect(stderr).toContain('must be idle')
})
test('arminstall rejects a differently typed acting entity', async () => {
    const proc = Bun.spawn(['bun', arm, 'selector-wrong-actor'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).not.toBe(0)
    expect(stderr).toContain('not a Ship')
})
test('arminstall settles completed cargo before using a selector', async () => {
    const proc = Bun.spawn(['bun', arm, 'selector-completed'], {stdout: 'pipe', stderr: 'pipe'})
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect(code).toBe(0)
    expect(stderr).not.toContain('AssertionError')
})
async function run(path: string, value: string) {
    const proc = Bun.spawn(['bun', path, value], {stdout: 'pipe', stderr: 'pipe'})
    const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ])
    return {stdout, stderr, code}
}
for (const command of ['deploy', 'addmodule', 'rmmodule', 'swapmodule']) {
    test(`${command} rejects a differently typed acting entity`, async () => {
        const proc = Bun.spawn(['bun', helper, command, 'wrong-actor'], {
            stdout: 'pipe',
            stderr: 'pipe',
        })
        const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
        expect(code).not.toBe(0)
        expect(stderr).toContain('not a Ship')
    })
    test(`${command} settles completed cargo before using a selector`, async () => {
        const proc = Bun.spawn(['bun', helper, command, 'completed'], {
            stdout: 'pipe',
            stderr: 'pipe',
        })
        const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
        expect({stderr, code}).toEqual({stderr: '', code: 0})
    })
    test(`${command} submits a selected stack`, async () => {
        expect(await run(helper, command)).toEqual({stdout: '', stderr: '', code: 0})
    })
}
for (const mode of ['selector-two', 'selector-same', 'selector-reserved', 'selector-best']) {
    test(`arminstall reserves modules: ${mode}`, async () => {
        const result = await run(arm, mode)
        expect(result.code).toBe(0)
        expect(result.stdout).toBe('')
    })
}
test('arminstall refuses when the second slot has no available module', async () => {
    const result = await run(arm, 'selector-short')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('requested 1 from one stack')
})

for (const command of ['deploy', 'addmodule', 'rmmodule']) {
    test(`${command} filters packed identities by modules before selection`, async () => {
        const proc = Bun.spawn(['bun', helper, command, 'filter'], {stdout: 'pipe', stderr: 'pipe'})
        const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
        expect({stderr, code}).toEqual({stderr: '', code: 0})
    })
}

test('arminstall rejects equals syntax', async () => {
    const result = await run(arm, 'selector-equals')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('Use <slot>:<item-id>:<stack-id>')
})

test('addmodule filters to a scalar incoming module', async () => {
    const proc = Bun.spawn(['bun', helper, 'addmodule', 'module-filter'], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})

test('deploy help explains module filtering and literal overrides', async () => {
    const proc = Bun.spawn(['bun', helper, 'deploy', 'help'], {stdout: 'pipe', stderr: 'pipe'})
    const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    expect(code).toBe(0)
    expect(stdout).toContain('selector: filter cargo by modules')
    expect(stdout).toMatch(/literal: override\s+the modules vector/)
})

test('addmodule help describes incoming modules and packed target filtering', async () => {
    const proc = Bun.spawn(['bun', helper, 'addmodule', 'help'], {stdout: 'pipe', stderr: 'pipe'})
    const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    expect(code).toBe(0)
    expect(stdout).toContain('Incoming modules must carry no installed modules')
    expect(stdout).toContain('--target-modules')
    expect(stdout).not.toContain('pass --modules if the module itself is a packed entity')
})

test('addmodule selector skips a module row with installed modules', async () => {
    const proc = Bun.spawn(['bun', helper, 'addmodule', 'module-skip'], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
    expect({stderr, code}).toEqual({stderr: '', code: 0})
})
for (const scenario of ['module-literal', 'module-override', 'module-only-bad']) {
    test(`addmodule refuses non-scalar incoming modules: ${scenario}`, async () => {
        const proc = Bun.spawn(['bun', helper, 'addmodule', scenario], {
            stdout: 'pipe',
            stderr: 'pipe',
        })
        const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
        expect(code).not.toBe(0)
        expect(stderr).toMatch(/scalar/i)
    })
}
