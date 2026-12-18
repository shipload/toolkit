import {expect, spyOn, test} from 'bun:test'
import {buildAction, upgradeActions, SUBCOMMAND} from '../../../src/commands/action/upgrade'
import {upgradeCargoItems} from '../../../src/lib/upgrade'
import {buildAction as depotTake, toCargoItems} from '../../../src/commands/action/depot-cargo'

test('upgrade follows the Depot take', async () => {
    const guard = spyOn(globalThis, 'fetch').mockImplementation(() => {
        throw new Error('Unexpected network access')
    })
    const calls: unknown[][] = []
    const sl = {
        actions: {
            depottake: (...args: unknown[]) => {
                calls.push(args)
                return {name: 'depottake', args}
            },
            upgrade: (...args: unknown[]) => {
                calls.push(args)
                return {name: 'upgrade', args}
            },
        },
    }
    const inputs = [{itemId: 301, stackId: 12n, quantity: 4, modules: []}]
    const take = await depotTake('take', {shipId: 1n, depotId: 3n, inputs}, sl as never)
    const action = await buildAction(
        {
            entityType: 'ship',
            entityId: 1n,
            targetId: 2n,
            targetItemId: 10211,
            inputs,
        },
        sl as never
    )
    expect(upgradeActions([take], action).map((a) => String(a.name))).toEqual([
        'depottake',
        'upgrade',
    ])
    expect(calls).toEqual([
        [1n, 3n, toCargoItems(inputs), undefined],
        [1n, 2n, 10211, upgradeCargoItems(inputs)],
    ])
    expect(SUBCOMMAND.build({entityType: 'ship', entityId: 1n}).helpInformation()).toContain(
        '--from'
    )
    expect(guard).not.toHaveBeenCalled()
    guard.mockRestore()
})

test('upgrade help explains when a dock hull applies', () => {
    const command = SUBCOMMAND.build({entityType: 'ship', entityId: 1n})
    let output = ''
    command.configureOutput({
        writeOut: (text) => {
            output += text
        },
    })
    command.outputHelp()
    expect(output).toContain('once the inputs are delivered')
})
