import {expect, test} from 'bun:test'
import {join} from 'node:path'
const helper = join(import.meta.dir, '../../helpers/recipe-validation.ts')
async function run(command: string, scenario: string) {
    const proc = Bun.spawn(['bun', helper, command, scenario], {stdout: 'pipe', stderr: 'pipe'})
    const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ])
    return {stdout, stderr, code}
}
for (const command of ['craft', 'craftjob']) {
    for (const scenario of ['unmatched', 'unmatched-exact']) {
        test(`${command} refuses an input outside every recipe slot: ${scenario}`, async () => {
            const result = await run(command, scenario)
            expect(result.code).not.toBe(0)
            expect(result.stderr).toContain('101:5')
        })
    }
    test(`${command} names the 32-entry limit when one unit cannot fit`, async () => {
        const result = await run(command, 'unsplittable')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toMatch(/32.*input/i)
        expect(result.stderr).not.toMatch(/energy/i)
    })
    test(`${command} names the input limit when a later unit spans too many stacks`, async () => {
        const result = await run(command, 'later-unit')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toMatch(/32.*input/i)
        expect(result.stderr).not.toMatch(/energy/i)
    })
    test(`${command} still reports an actual energy shortage`, async () => {
        const result = await run(command, 'energy')
        expect(result.code).not.toBe(0)
        expect(result.stderr).toMatch(/energy/i)
        expect(result.stderr).not.toMatch(/32.*input/i)
    })
    test(`${command} accepts the alternate donor subclass`, async () => {
        expect(await run(command, 'alternate')).toEqual({stdout: '', stderr: '', code: 0})
    })
}
