import {expect, test} from 'bun:test'
import {join} from 'node:path'

const helper = join(import.meta.dir, '../../helpers/selector-help.ts')
for (const [command, example] of [
    ['craft', '10003 1 301:any:10'],
    ['craftjob', '10003 1 301:any:10'],
    ['deploy', '10210:any:1'],
    ['load', '301:any:100'],
    ['unload', '301:any:100'],
    ['blend', 'at least two stacks'],
    ['addmodule', 'overrides the modules vector'],
]) {
    test(`${command} selector help uses valid examples and explains behavior`, async () => {
        const proc = Bun.spawn(['bun', helper, command], {stdout: 'pipe', stderr: 'pipe'})
        const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
        expect(code).toBe(0)
        expect(stdout).toContain(example)
    })
}
