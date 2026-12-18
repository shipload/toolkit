import {expect, test} from 'bun:test'
import {buildAction} from '../../../src/commands/action/resolve'
import {getLocalShipload} from '../../helpers/shipload'

test('resolve builds action for ship', async () => {
    const action = await buildAction({entityType: 'ship', entityId: 42n}, getLocalShipload())
    expect(action.name.toString()).toBe('resolve')
})

test('due dock upgrades can resolve without completed tasks when inputs are delivered', async () => {
    const {dockUpgradeDecision} = await import('../../../src/commands/action/resolve')
    const now = new Date('2026-01-01T12:00:00Z')
    const hold = {
        kind: 6,
        counterpart: {entity_type: 'builddock', entity_id: 2},
        until: {toDate: () => now},
    }
    const job = {targetId: 42, owner: 'alice', deposited: true, completesAt: now}
    expect(
        await dockUpgradeDecision(
            {id: 42n, owner: 'alice', holds: [hold]} as never,
            now,
            async () => [job] as never
        )
    ).toEqual(job)
    expect(
        await dockUpgradeDecision(
            {id: 42n, owner: 'alice', holds: []} as never,
            now,
            async () => []
        )
    ).toBeUndefined()
    expect(
        await dockUpgradeDecision(
            {id: 42n, owner: 'alice', holds: [hold]} as never,
            now,
            async () => [{...job, deposited: false}] as never
        )
    ).toEqual({...job, deposited: false})
})

test('command sends a due dock resolve without completed tasks', async () => {
    const {join} = await import('node:path')
    const proc = Bun.spawn(['bun', join(import.meta.dir, '../../helpers/dock-resolve.ts')], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const stderr = await new Response(proc.stderr).text()
    expect({exit: await proc.exited, stderr}).toEqual({exit: 0, stderr: ''})
})

test('resolve receipt reports the applied hull', async () => {
    const {join} = await import('node:path')
    const proc = Bun.spawn(['bun', join(import.meta.dir, '../../helpers/dock-receipt.ts')], {
        stdout: 'pipe',
        stderr: 'pipe',
    })
    const stderr = await new Response(proc.stderr).text()
    expect({exit: await proc.exited, stderr}).toEqual({exit: 0, stderr: ''})
})

test('resolve help describes the dock upgrade prerequisites', async () => {
    const {SUBCOMMAND} = await import('../../../src/commands/action/resolve')
    let output = ''
    const command = SUBCOMMAND.build({entityType: 'ship', entityId: 42n})
    command.configureOutput({
        writeOut: (text) => {
            output += text
        },
    })
    command.outputHelp()
    expect(output).toContain('inputs delivered')
    expect(output).toContain('done time')
})
