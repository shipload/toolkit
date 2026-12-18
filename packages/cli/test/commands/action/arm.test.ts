import {afterEach, beforeEach, describe, expect, spyOn, test} from 'bun:test'

let networkGuard: ReturnType<typeof spyOn>
beforeEach(() => {
    networkGuard = spyOn(globalThis, 'fetch').mockImplementation(() => {
        throw new Error('Unexpected network access')
    })
})
afterEach(() => networkGuard.mockRestore())
import {buildArmInstall, buildArmRemove, parseInstallEntry} from '../../../src/commands/action/arm'
import {getLocalShipload} from '../../helpers/shipload'

describe('Assembly Arm commands', () => {
    test('parses slot and cargo selectors', () => {
        expect(parseInstallEntry('2:10100:42')).toEqual({slot: 2, itemId: 10100, stackId: 42n})
        expect(() => parseInstallEntry('2:10100')).toThrow()
    })
    test('builds install actions for one and several modules', async () => {
        const sl = getLocalShipload()
        for (const entries of [
            [parseInstallEntry('0:10100:1')],
            [parseInstallEntry('0:10100:1'), parseInstallEntry('1:10101:2')],
        ]) {
            const action = await buildArmInstall(1n, 2n, entries, sl)
            expect(action.name.toString()).toBe('arminstall')
            const data = action.decodeData(sl.server.abi) as {
                ship_id: unknown
                structure_id: unknown
                modules: {module_index: unknown; module_ref: {item_id: unknown; stats: unknown}}[]
            }
            expect(String(data.ship_id)).toBe('1')
            expect(String(data.structure_id)).toBe('2')
            expect(
                data.modules.map((e) => [
                    Number(e.module_index),
                    Number(e.module_ref.item_id),
                    String(e.module_ref.stats),
                ])
            ).toEqual(entries.map((e) => [e.slot, e.itemId, String(e.stackId)]))
        }
    })
    test('builds a remove action', async () => {
        const action = await buildArmRemove(1n, 2n, [0, 1], getLocalShipload())
        expect(action.name.toString()).toBe('armremove')
        const data = action.decodeData(getLocalShipload().server.abi) as {
            ship_id: unknown
            structure_id: unknown
            module_indices: {array: Uint8Array}
        }
        expect(String(data.ship_id)).toBe('1')
        expect(String(data.structure_id)).toBe('2')
        expect(Array.from(data.module_indices.array)).toEqual([0, 1])
    })
})

import {preflightArm, INSTALL, REMOVE} from '../../../src/commands/action/arm'
import type {EntitySnapshot} from '../../../src/lib/snapshot'

const ship = {
    type: 'ship',
    id: 1n,
    owner: 'alice',
    entity_name: '',
    coordinates: {x: 1n, y: 2n, z: 0n},
    cargomass: 0n,
    cargo: [{item_id: 10100n, stats: 1n, quantity: 1n, modules: []}],
    builder: {speed: 1n, drain: 0n},
    is_idle: true,
    modules: [],
    lanes: [],
} as unknown as EntitySnapshot
const structure = {
    ...ship,
    type: 'warehouse',
    id: 2n,
    item_id: 10205,
    builder: undefined,
    modules: [{installed: null}, {installed: null}],
} as unknown as EntitySnapshot

describe('Assembly Arm preflight', () => {
    const entry = parseInstallEntry('0:10100:1')
    test('checks ownership, location, kind, Arm and idle structure', () => {
        expect(() =>
            preflightArm({...ship, builder: undefined}, structure, 'alice', [0], [entry])
        ).toThrow(/Assembly Arm/)
        expect(() =>
            preflightArm(ship, {...structure, owner: 'bob'}, 'alice', [0], [entry])
        ).toThrow(/owned/)
        expect(() =>
            preflightArm(
                ship,
                {...structure, coordinates: {...structure.coordinates, x: 9n}},
                'alice',
                [0],
                [entry]
            )
        ).toThrow(/location/)
        expect(() =>
            preflightArm(ship, {...structure, item_id: 10210}, 'alice', [0], [entry])
        ).toThrow(/structure/)
        expect(() =>
            preflightArm(
                ship,
                {...structure, lanes: [{schedule: {tasks: [{}]}}] as never},
                'alice',
                [0],
                [entry]
            )
        ).toThrow(/resolv/i)
        expect(() =>
            preflightArm(ship, {...structure, holds: [{}] as never}, 'alice', [0], [entry])
        ).toThrow(/resolv/i)
    })
    test('checks slots, cargo and shared compatibility', () => {
        expect(() => preflightArm(ship, structure, 'alice', [9], [entry])).toThrow(/does not exist/)
        expect(() => preflightArm(ship, structure, 'alice', [0, 0], [entry, entry])).toThrow(/once/)
        expect(() => preflightArm({...ship, cargo: []}, structure, 'alice', [0], [entry])).toThrow(
            /missing/
        )
        expect(() => preflightArm(ship, structure, 'alice', [0], [entry])).toThrow(
            /cannot go in slot/
        )
        expect(() => preflightArm(ship, structure, 'alice', [0])).toThrow(/empty/)
        const occupied = {
            ...structure,
            modules: [{installed: {item_id: 10101, stats: 0}}, {installed: null}],
        } as unknown as EntitySnapshot
        expect(() => preflightArm(ship, occupied, 'alice', [0], [entry])).toThrow(/already holds/)
        const tierEntry = parseInstallEntry('0:11101:1')
        const tierShip = {...ship, cargo: [{item_id: 11101n, stats: 1n, quantity: 1n}]}
        expect(() => preflightArm(tierShip, structure, 'alice', [0], [tierEntry])).toThrow(/T2.*T1/)
        expect(() => preflightArm(ship, occupied, 'alice', [0])).not.toThrow()
    })
    test('help gives examples', () => {
        const ctx = {entityType: 'ship' as const, entityId: 1n}
        let output = ''
        for (const sub of [INSTALL, REMOVE])
            sub.build(ctx)
                .configureOutput({
                    writeOut: (text) => {
                        output += text
                    },
                })
                .outputHelp()
        expect(output).toContain('arminstall 2 0:10103:42')
        expect(output).toContain('armremove 2 0')
    })
})

for (const scenario of [
    'install',
    'estimate-move',
    'estimate-recharge',
    'estimate-remove',
    'submitted',
    'handed-off',
    'refused',
] as const) {
    test(`Assembly Arm command path: ${scenario}`, async () => {
        const helper = new URL('../../helpers/arm-integration.ts', import.meta.url).pathname
        const proc = Bun.spawn(['bun', helper, scenario], {stdout: 'pipe', stderr: 'pipe'})
        const [stdout, stderr, code] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
            proc.exited,
        ])
        expect({
            code,
            stdout,
            stderr: stderr.replace(/Detected alien instance of coordinates[^\n]*\n/g, ''),
        }).toEqual({code: 0, stdout: '', stderr: ''})
    })
}
