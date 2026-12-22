import { describe, expect, test } from "bun:test";
import { performTransact, signingHandoffLines } from "../../src/lib/session";

describe("session lazy initialization", () => {
	test("exports getter functions, not pre-initialized values", async () => {
		const mod = await import("../../src/lib/session");
		expect(typeof mod.getSession).toBe("function");
		expect(typeof mod.getAccountName).toBe("function");
		expect(typeof mod.getPublicKey).toBe("function");
	});
});

describe("performTransact", () => {
	test("propagates the raw chain error so callers can format it", async () => {
		const fakeSession = {
			transact: async () => {
				throw {
					response: {
						json: {
							error: {
								details: [{ message: "assertion failure with message: boom" }],
							},
						},
					},
				};
			},
		};

		// @ts-expect-error minimal session shape for test
		const call = performTransact(fakeSession, { action: {} }, { description: "test" });

		await expect(call).rejects.toMatchObject({
			response: { json: { error: { details: [{ message: expect.stringContaining("boom") }] } } },
		});
	});
});

describe("signingHandoffLines", () => {
	test("says the action takes effect once the link is signed", () => {
		const lines = signingHandoffLines("Founding company", "https://sign.example/x", ["nex.shipload::foundcompany {}"]);
		expect(lines[0]).toBe("Founding company");
		expect(lines.join("\n")).toContain("It takes effect once you sign it with your wallet:");
		expect(lines).toContain("https://sign.example/x");
		expect(lines.at(-1)).toBe("nex.shipload::foundcompany {}");
	});
});

test('craft receipts remind players to collect once for single, multiple and missing returns', async () => {
    const reminder = 'Collect output after the job finishes: shiploadcli ship <id> claimcraft <job>'
    const receipt = {job_id: 7, starts_at: '2026-09-15T14:20:00.000', completes_at: '2026-09-15T14:50:00.000'}
    for (const traces of [[{return_value_data: receipt}], [{return_value_data: receipt}, {return_value_data: receipt}], [{}]]) {
        const logs: string[] = []
        const original = console.log
        console.log = (...args: unknown[]) => { logs.push(args.join(' ')) }
        try {
            const session = {transact: async () => ({response: {transaction_id: 'abc', processed: {action_traces: traces}}})}
            await performTransact(session, {actions: traces.map(() => ({name: 'craftjob'}))} as never)
        } finally { console.log = original }
        expect(logs.filter((line) => line.includes(reminder))).toHaveLength(1)
    }
})

test('post-transaction hints skip refused and handed-off transactions', async () => {
    const {maybeAwaitAndPrint} = await import('../../src/lib/wait')
    for (const status of ['refused', 'handed-off'] as const) {
        await maybeAwaitAndPrint(1n, {wait: true}, {status, txid: '', snapshots: new Map()})
    }
})

test('submitted transactions print the scheduled completion hint', async () => {
    const {maybeAwaitAndPrint} = await import('../../src/lib/wait')
    const {ServerContract} = await import('@shipload/sdk')
    const start = new Date().toISOString().slice(0, 23)
    const entity = ServerContract.Types.entity_info.from({
        projected_at: 0, type: 'ship', id: 1, owner: 'alice', entity_name: '',
        coordinates: {x: 0, y: 0, z: 0}, item_id: 10210, cargomass: 0, cargo: [], modules: [],
        gatherer_lanes: [], crafter_lanes: [], builder_lanes: [], loader_lanes: [], holds: [],
        lanes: [{lane_key: 0, schedule: {started: start, tasks: [{type: 5, duration: 300, cancelable: 0, cargo: [], couplings: []}]}}],
    })
    const logs: string[] = []
    const original = console.log
    console.log = (...args: unknown[]) => { logs.push(args.join(' ')) }
    try {
        await maybeAwaitAndPrint(1n, {}, {status: 'submitted', txid: 'abc', snapshots: new Map([['1', entity]])})
    } finally { console.log = original }
    expect(logs.join(' ')).toContain('completes in')
})

test('task receipts preserve output and read a shared holder once per transaction', async () => {
    const {spyOn} = await import('bun:test')
    const snapshots = await import('../../src/lib/snapshot')
    const reads: bigint[] = []
    const fetch = spyOn(snapshots, 'getEntitySnapshot').mockImplementation(async (id) => {
        reads.push(BigInt(id))
        return {lanes: [], holds: []} as never
    })
    const logs: string[] = []
    const log = spyOn(console, 'log').mockImplementation((...args) => { logs.push(args.join(' ')) })
    const receipt = {entities: [{entity_id: '7', entity_type: 'ship', task_count: 1, schedule_started: '2026-01-01T00:00:00.000'}]}
    const session = {transact: async () => ({response: {transaction_id: 'abc', processed: {action_traces: [{return_value_data: receipt}, {return_value_data: receipt}]}}})}
    try {
        await performTransact(session, {actions: [{name: 'claimcraft'}, {name: 'claimcraft'}]} as never)
    } finally {
        fetch.mockRestore()
        log.mockRestore()
    }
    expect(reads).toEqual([7n])
    expect(logs.filter((line) => line === 'ship 7: queued 1 task (0 tasks in queue)')).toHaveLength(2)
})

describe('decideSigning', () => {
    const base = {
        actor: 'agent.gm',
        permission: 'shipload',
        gameContract: 'eon.shipload',
        platformContract: 'nex.shipload',
        atomicAssetsContract: 'atomicassets',
    }
    const wrap = [
        {account: 'eon.shipload', name: 'resolve', authorization: [], data: {}},
        {account: 'nex.shipload', name: 'wrapcargo', authorization: [], data: {}},
        {account: 'atomicassets', name: 'setlastpayer', authorization: [{actor: 'agent.gm', permission: 'active'}], data: {}},
    ]

    test('routes each action of a wrap to its own tier when trading is set up', async () => {
        const {decideSigning} = await import('../../src/lib/session')
        const decision = decideSigning(
            {...base, platformPermission: 'shipload.nex', tradingPermission: 'shipload.mkt'} as never,
            wrap as never
        )
        expect(decision.kind).toBe('restricted')
        const routed = decision.kind === 'restricted' ? decision.actions : []
        expect(routed.map((a) => (a.authorization ?? []).map(String).join())).toEqual([
            'agent.gm@shipload',
            'agent.gm@shipload.mkt',
            'agent.gm@shipload.mkt',
        ])
    })

    test('hands a wrap to a signing link without the trading tier, even with the platform tier', async () => {
        const {decideSigning} = await import('../../src/lib/session')
        expect(decideSigning({...base, platformPermission: 'shipload.nex'} as never, wrap as never).kind).toBe('link')
    })

    test('keeps contribute on a signing link and other platform actions on the platform tier', async () => {
        const {decideSigning} = await import('../../src/lib/session')
        const config = {...base, platformPermission: 'shipload.nex', tradingPermission: 'shipload.mkt'} as never
        const contribute = [{account: 'nex.shipload', name: 'contribute', authorization: [], data: {}}]
        expect(decideSigning(config, contribute as never).kind).toBe('link')
        const deposit = decideSigning(config, [{account: 'nex.shipload', name: 'cancelunwrap', authorization: [], data: {}}] as never)
        expect(deposit.kind === 'restricted' && deposit.actions.map((a) => (a.authorization ?? []).map(String).join())).toEqual(['agent.gm@shipload.nex'])
    })

    test('signs directly with a full-permission key', async () => {
        const {decideSigning} = await import('../../src/lib/session')
        expect(decideSigning({...base, permission: 'active'} as never, wrap as never).kind).toBe('direct')
    })
})
