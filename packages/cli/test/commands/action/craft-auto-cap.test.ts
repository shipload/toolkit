import {expect, test} from 'bun:test'
import {join} from 'node:path'
import {getRecipe} from '@shipload/sdk'
const helper = join(import.meta.dir, '../../helpers/craft-auto-cap.ts')
const perCraft = getRecipe(10003)?.inputs.find((input) => input.itemId === 301)?.quantity
if (perCraft === undefined) throw new Error('Recipe 10003 needs a Gas input')
async function run(command: string, kind: string, amount: number, mode: string) {
    const proc = Bun.spawn(['bun', helper, command, kind, String(amount), mode], {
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
for (const command of ['craft', 'craftjob']) {
    for (const kind of ['literal', 'selector']) {
        test(`${command} plans 64 exact ${kind} stacks`, async () => {
            expect(await run(command, kind, perCraft, 'estimate')).toEqual({
                stdout: '',
                stderr: '',
                code: 0,
            })
        })
        test(`${command} submits legal batches for 64 ${kind} stacks`, async () => {
            expect(await run(command, kind, perCraft, 'submit')).toEqual({
                stdout: '',
                stderr: '',
                code: 0,
            })
        })
        for (const mode of ['estimate', 'without']) {
            test(`${command} refuses excess ${kind} input with mode ${mode}`, async () => {
                const result = await run(command, kind, perCraft + 1, mode)
                expect(result.code).not.toBe(0)
                expect(result.stderr).toContain(
                    `needs ${perCraft * 64} units (${perCraft} × 64), got ${(perCraft + 1) * 64}`
                )
            })
        }
        test(`${command} refuses 64 ${kind} stacks without auto-recharge`, async () => {
            const result = await run(command, kind, perCraft, 'without')
            expect(result.code).not.toBe(0)
            expect(result.stderr).toContain('at most 32 input entries')
        })
    }
}

for (const command of ['craft', 'craftjob']) {
    test(`${command} rejects excess on the ordinary auto-recharge path`, async () => {
        const result = await run(command, 'literal', perCraft + 1, 'small-excess')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toContain(`needs ${perCraft} units`)
    })
    test(`${command} rejects insufficient cargo before planning`, async () => {
        const result = await run(command, 'literal', perCraft - 1, 'estimate')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toContain(`needs ${perCraft * 64} units`)
    })
}
