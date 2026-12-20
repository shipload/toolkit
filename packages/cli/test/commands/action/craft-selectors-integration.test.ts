import {expect, test} from 'bun:test'
import {join} from 'node:path'

const helper = join(import.meta.dir, '../../helpers/craft-selector-integration.ts')
async function run(command: string, source: string, variant: string) {
    const proc = Bun.spawn(['bun', helper, command, source, variant], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ])
    return {stdout, stderr, code}
}
for (const command of ['craft', 'craftjob', 'upgrade', 'buildjob']) {
    test(`${command} rejects cargo from a differently typed acting entity`, async () => {
        const result = await run(command, 'hold', 'wrong-actor')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toContain('not a Ship')
    })
    test(`${command} keeps incoming literal cargo separate from held selector cargo`, async () => {
        expect(await run(command, 'hold', 'mixed-incoming')).toEqual({
            stdout: '',
            stderr: '',
            code: 0,
        })
    })
}
test('craft Depot estimate checks the input cap before requesting a shuttle quote', async () => {
    const result = await run('craft', 'depot', 'cap-estimate')
    expect(result.code).not.toBe(0)
    expect(result.stderr).toContain('at most 32 input entries')
})
for (const command of ['craft', 'craftjob']) {
    test(`${command} Depot auto-recharge checks its single-action input cap before quoting`, async () => {
        const result = await run(command, 'depot', 'depot-auto-cap')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toContain('at most 32 input entries')
    })
}
for (const [command, type] of [
    ['craftjob', 'Workshop'],
    ['buildjob', 'Construction Dock'],
]) {
    test(`${command} checks its named target type`, async () => {
        const result = await run(command, 'hold', 'wrong-target')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toContain(`not a ${type}`)
    })
}
for (const command of ['craft', 'craftjob', 'upgrade', 'buildjob']) {
    test(`${command} settles completed cargo before debiting its selector`, async () => {
        expect(await run(command, 'hold', 'completed')).toEqual({stdout: '', stderr: '', code: 0})
    })
    for (const source of ['hold', 'depot']) {
        for (const variant of ['split', 'best', 'all']) {
            test(`${command} ${source} resolves ${variant} into submitted action`, async () => {
                expect(await run(command, source, variant)).toEqual({
                    stdout: '',
                    stderr: '',
                    code: 0,
                })
            })
        }
    }
    test(`${command} rejects more than 32 expanded entries`, async () => {
        const result = await run(command, 'hold', 'cap')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toContain('at most 32 input entries')
    })
    test(`${command} estimate shows resolved input stacks`, async () => {
        expect(await run(command, 'hold', 'estimate')).toEqual({stdout: '', stderr: '', code: 0})
    })
}
for (const variant of ['split', 'best']) {
    test(`craft warehouse resolves ${variant} into submitted action`, async () => {
        expect(await run('craft', 'warehouse', variant)).toEqual({stdout: '', stderr: '', code: 0})
    })
}
test('craft resolves the reported Depot 3 request into submitted actions', async () => {
    expect(await run('craft', 'depot', 'player')).toEqual({stdout: '', stderr: '', code: 0})
})

for (const command of ['craft', 'craftjob']) {
    for (const [variant, message] of [
        ['donor-multiple', 'at most one entity donor'],
        ['donor-quantity', 'quantity must be 1'],
    ]) {
        test(`${command} rejects ${variant} before submitting`, async () => {
            const result = await run(command, 'hold', variant)
            expect(result.code).not.toBe(0)
            expect(result.stderr).toContain(message)
        })
    }
}

test('warehouse craft does not select pending output', async () => {
    expect(await run('craft', 'warehouse', 'future')).toEqual({stdout: '', stderr: '', code: 0})
})

for (const command of ['craft', 'craftjob']) {
    for (const source of ['hold', 'depot']) {
        test(`${command} ${source} selects an unequipped donor`, async () => {
            expect(await run(command, source, 'donor-equipped')).toEqual({
                stdout: '',
                stderr: '',
                code: 0,
            })
        })
        test(`${command} ${source} refuses equipped donors`, async () => {
            const result = await run(command, source, 'donor-none')
            expect(result.code).not.toBe(0)
            expect(result.stderr).toContain('installed modules')
        })
    }
}

for (const command of ['craft', 'craftjob', 'upgrade', 'buildjob']) {
    test(`${command} literal estimate does not add selector output`, async () => {
        expect(await run(command, 'hold', 'literal-estimate')).toEqual({
            stdout: '',
            stderr: '',
            code: 0,
        })
    })
}

for (const command of ['craft', 'craftjob', 'upgrade', 'buildjob']) {
    for (const source of ['hold', 'depot']) {
        test(`${command} ${source} consolidates shared identities`, async () => {
            expect(await run(command, source, 'pool')).toEqual({stdout: '', stderr: '', code: 0})
        })
    }
}

for (const command of ['craft', 'craftjob', 'upgrade', 'buildjob']) {
    test(`${command} hold selectors exclude queued output`, async () => {
        expect(await run(command, 'hold', 'future')).toEqual({stdout: '', stderr: '', code: 0})
    })
}

for (const command of ['craft', 'craftjob']) {
    for (const variant of ['donor-literal', 'donor-literal-only']) {
        test(`${command} refuses an equipped literal donor: ${variant}`, async () => {
            const result = await run(command, 'hold', variant)
            expect(result.code).not.toBe(0)
            expect(result.stderr).toContain('installed modules')
        })
    }
}
