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
