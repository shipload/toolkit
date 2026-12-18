import {expect, test} from 'bun:test'
import {join} from 'node:path'

for (const mode of ['depot', 'depot-ok', 'warehouse']) {
    test(`${mode} source estimate handles the take state`, async () => {
        const proc = Bun.spawn(
            ['bun', join(import.meta.dir, '../../helpers/craft-storage-estimate.ts'), mode],
            {stdout: 'pipe', stderr: 'pipe'}
        )
        const stderr = await new Response(proc.stderr).text()
        expect({exit: await proc.exited, stderr}).toEqual({exit: 0, stderr: ''})
    })
}
