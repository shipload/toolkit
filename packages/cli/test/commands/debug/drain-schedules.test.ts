import {expect, test} from 'bun:test'
import {runDrainSchedules} from '../../../src/commands/debug/drain-schedules'

for (const status of ['refused', 'handed-off'] as const) {
    test(`drain stops on ${status} without counting or retrying it`, async () => {
        const logs: string[] = []
        const original = console.log
        console.log = (...args: unknown[]) => {
            logs.push(args.join(' '))
        }
        let calls = 0
        const row = {
            id: 1,
            kind: 'ship',
            lanes: [{lane_key: {toNumber: () => 0}, schedule: {tasks: [{}]}}],
        }
        try {
            await runDrainSchedules(
                {},
                {
                    rows: async () => [row],
                    resolve: () => ({}) as never,
                    submit: async () => {
                        calls++
                        return {status, txid: '', snapshots: new Map()}
                    },
                }
            )
        } finally {
            console.log = original
        }
        expect(calls).toBe(1)
        expect(logs.join('\n')).toContain(status === 'refused' ? 'ship:1' : 'Signing handoff')
        expect(logs.join('\n')).not.toContain('Total resolves: 1')
    })
}

test('a refused entity is not retried after another entity submits', async () => {
    const logs: string[] = []
    const original = console.log
    console.log = (...args: unknown[]) => {
        logs.push(args.join(' '))
    }
    const makeRow = (id: string) => ({
        id: {toString: () => id},
        kind: {toString: () => 'ship'},
        lanes: [{lane_key: {toNumber: () => 0}, schedule: {tasks: [{}]}}],
    })
    const calls: string[] = []
    let pass = 0
    try {
        await runDrainSchedules(
            {},
            {
                rows: async () => (++pass === 1 ? [makeRow('1'), makeRow('2')] : [makeRow('1')]),
                resolve: (id) => id as never,
                submit: async (id) => {
                    calls.push(String(id))
                    return {
                        status: String(id) === '1' ? 'refused' : 'submitted',
                        txid: '',
                        snapshots: new Map(),
                    }
                },
            }
        )
    } finally {
        console.log = original
    }
    expect(calls).toEqual(['1', '2'])
    expect(logs.join('\n')).toContain('ship:1')
    expect(logs.join('\n')).toContain('Total resolves: 1')
})
