import {afterEach, beforeEach, describe, expect, spyOn, test} from 'bun:test'
import {
    buildAction as craftjob,
    loadCraftRoute,
    SUBCOMMAND as craftjobCommand,
} from '../../../src/commands/action/craftjob'
import {
    buildAction as buildjob,
    SUBCOMMAND as buildjobCommand,
} from '../../../src/commands/action/buildjob'
import {assertJobDepositsResolved, parseJobStorageSource} from '../../../src/lib/storage-source'
import {toCargoItem} from '../../../src/lib/cargo-resolve'
import {upgradeCargoItems} from '../../../src/lib/upgrade'
import {renderTakeEstimate} from '../../../src/lib/storage-source'
import {takeQuoteWindow, storageWorkWindow} from '../../../src/lib/storage-source'
import {UInt8, UInt32} from '@wharfkit/antelope'

let guard: ReturnType<typeof spyOn>
beforeEach(() => {
    guard = spyOn(globalThis, 'fetch').mockImplementation(() => {
        throw new Error('Unexpected network access')
    })
})
afterEach(() => {
    expect(guard).not.toHaveBeenCalled()
    guard.mockRestore()
})

const inputs = [{itemId: 301, stackId: 12n, quantity: 4, modules: []}]
const captured: unknown[][] = []
const shipload = {
    actions: {
        craftjob: (...args: unknown[]) => {
            captured.push(args)
            return {name: 'craftjob'}
        },
        buildjob: (...args: unknown[]) => {
            captured.push(args)
            return {name: 'buildjob'}
        },
    },
}

describe('job storage sources', () => {
    test('a job without --from quotes the mover as its source', async () => {
        let request: unknown
        const sl = {
            shuttle: {
                craft: async (req: unknown) => {
                    request = req
                    return {options: []}
                },
            },
        }
        await loadCraftRoute(
            sl as never,
            {entityType: 'ship', entityId: 1n},
            {workshopId: 2n, recipeId: 10003, quantity: 1, inputs},
            'alice'
        )
        expect(request).toEqual({
            shipId: 1n,
            workshopId: 2n,
            recipeId: 10003,
            quantity: 1,
            sources: [{source_id: 1n, items: inputs.map(toCargoItem)}],
            candidates: [],
            recharge: undefined,
        })
        captured.length = 0
        await craftjob(
            {
                entityType: 'ship',
                entityId: 1n,
                workshopId: 2n,
                recipeId: 10003,
                quantity: 1,
                inputs,
            },
            shipload as never
        )
        expect(captured[0]).toEqual([
            1n,
            2n,
            10003,
            1,
            [{source_id: 1n, items: inputs.map(toCargoItem)}],
            undefined,
        ])
    })
    test('refuses unresolved landed Depot deposits before quoting', () => {
        expect(() => assertJobDepositsResolved(3n, {landed: [{}]} as never)).toThrow(
            'resolve Depot 3 first'
        )
        expect(() => assertJobDepositsResolved(3n, {landed: []} as never)).not.toThrow()
    })
    test('shows a blocked take reason', () => {
        expect(
            renderTakeEstimate({
                blocked: {code: 'not-stored', reason: 'cargo is missing'},
                options: [],
            } as never)
        ).toContain('cargo is missing')
    })
    test('does not schedule work after a blocked take', () => {
        const quote = {blocked: {code: 'not-stored', reason: 'cargo is missing'}, options: []}
        expect(takeQuoteWindow(quote as never)).toEqual({blocked: 'Take blocked: cargo is missing'})
    })
    test('places the work after both the take and its lane queue', () => {
        const now = new Date('2026-01-01T00:00:00Z')
        const ship = {
            modules: [{installed: {item_id: 10103}}],
            lanes: [
                {
                    lane_key: UInt8.from(1),
                    schedule: {
                        started: {toDate: () => now},
                        tasks: [{type: UInt8.from(0), duration: UInt32.from(180)}],
                    },
                },
            ],
            holds: [],
        }
        const ready = new Date(now.getTime() + 120000)
        const window = storageWorkWindow(ship as never, 'loader', now, ready, 20)
        expect(window).toEqual({
            start: new Date(now.getTime() + 180000),
            finish: new Date(now.getTime() + 200000),
        })
    })
    test('craftjob builds one action with the Depot source', async () => {
        captured.length = 0
        const action = await craftjob(
            {
                entityType: 'ship',
                entityId: 1n,
                workshopId: 2n,
                recipeId: 10003,
                quantity: 1,
                inputs,
                sourceId: 3n,
            },
            shipload as never
        )
        expect([action.name]).toEqual(['craftjob'])
        expect(captured[0]).toEqual([
            1n,
            2n,
            10003,
            1,
            [{source_id: 3n, items: inputs.map(toCargoItem)}],
            undefined,
        ])
    })
    test('buildjob builds one action with the Depot source', async () => {
        captured.length = 0
        const action = await buildjob(
            {
                entityType: 'ship',
                entityId: 1n,
                dockId: 2n,
                targetItemId: 10211,
                inputs,
                sourceId: 3n,
            },
            shipload as never
        )
        expect([action.name]).toEqual(['buildjob'])
        expect(captured[0]).toEqual([
            1n,
            2n,
            10211,
            [{source_id: 3n, items: upgradeCargoItems(inputs)}],
            undefined,
        ])
    })
    test('refuses warehouses for jobs', () => {
        expect(() => parseJobStorageSource('warehouse:3')).toThrow(
            'Workshop and build jobs can draw from a Depot, not a Warehouse.'
        )
    })
    test('job help documents --from', () => {
        for (const command of [craftjobCommand, buildjobCommand])
            expect(command.build({entityType: 'ship', entityId: 1n}).helpInformation()).toContain(
                '--from'
            )
    })
})

test('buildjob help explains when a dock hull applies', () => {
    const command = buildjobCommand.build({entityType: 'ship', entityId: 1n})
    let output = ''
    command.configureOutput({
        writeOut: (text) => {
            output += text
        },
    })
    command.outputHelp()
    expect(output).toContain('once the inputs are delivered')
})
