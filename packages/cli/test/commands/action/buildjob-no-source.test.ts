import {expect, test} from 'bun:test'
import {join} from 'node:path'

test('buildjob without --from quotes and books the mover cargo', async () => {
    const proc = Bun.spawn(['bun', join(import.meta.dir, '../../helpers/buildjob-no-source.ts')], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const stderr = await new Response(proc.stderr).text()
    expect({exit: await proc.exited, stderr}).toEqual({exit: 0, stderr: ''})
})
