import {expect, test} from 'bun:test'
import {join} from 'node:path'

const helper = join(import.meta.dir, '../helpers/cargo-move-integration.ts')

for (const [outcome, option] of [['refused', ''], ['refused', '--wait'], ['handed-off', ''], ['handed-off', '--wait'], ['submitted', '']] as const) {
    test(`cargo command handles ${outcome} ${option} with an existing schedule`, async () => {
        const proc = Bun.spawn(['bun', helper, outcome, option], {stdout: 'pipe', stderr: 'pipe'})
        const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
        expect({code, stdout, stderr}).toEqual({code: 0, stdout: '', stderr: ''})
    })
}

for (const outcome of ['refused', 'handed-off', 'submitted']) {
    test(`blend wait hint follows ${outcome}`, async () => {
        const proc = Bun.spawn(['bun', helper, outcome, '', 'blend'], {stdout: 'pipe', stderr: 'pipe'})
        const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
        expect({code, stdout, stderr}).toEqual({code: 0, stdout: '', stderr: ''})
    })
}
