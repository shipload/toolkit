import {expect, test, spyOn} from 'bun:test'
import {Name, PackedTransaction, PrivateKey} from '@wharfkit/antelope'
import {Session} from '@wharfkit/session'
import {WalletPluginPrivateKey} from '@wharfkit/wallet-plugin-privatekey'
import {chain} from '../../../src/lib/client'
import {formatItem} from '../../../src/lib/format'
import type {OwnedJob, ServerTypes} from '@shipload/sdk'
import {
    assertClaimable,
    buildAction,
    findOwnedJob,
    resolveAutoClaimShuttledBy,
    SUBCOMMAND,
    selectClaimJobs,
    validateClaimOptions,
    loadClaimJobs,
    claimAllServices,
    classifyClaimError,
} from '../../../src/commands/action/claimcraft'
import {getLocalShipload} from '../../helpers/shipload'

const JOB = {id: 42, building: 1001} as OwnedJob

test('claimcraft builds action with job, ship and optional shuttle', async () => {
    const action = await buildAction(
        {entityId: 1003n, jobId: 42n, shuttledBy: 15n},
        getLocalShipload()
    )
    expect(action.name.toString()).toBe('claimcraft')
    expect(action.account.toString()).toBe('eon.shipload')
    const decoded = action.decodeData(getLocalShipload().server.abi) as Record<string, unknown>
    expect(String(decoded.job_id)).toBe('42')
    expect(String(decoded.ship_id)).toBe('1003')
    expect(String(decoded.shuttled_by)).toBe('15')
})

test('claimcraft SUBCOMMAND takes a job id and the shuttle and wait options', () => {
    const cmd = SUBCOMMAND.build({entityType: 'ship', entityId: 1n})
    expect(cmd.name()).toBe('claimcraft')
    expect(cmd.registeredArguments.map((a) => a.name())).toEqual(['job-id'])
    const longs = cmd.options.map((o) => o.long)
    expect(longs).toEqual([
        '--all',
        '--workshop',
        '--shuttled-by',
        '--candidates',
        '--wait',
        '--track',
        '--json',
    ])
})

test('findOwnedJob names the account and the lookup when the job is not theirs', async () => {
    const sl = getLocalShipload()
    sl.jobs.getOwnedJob = (async (_owner, id) =>
        String(id) === '42' ? JOB : undefined) as typeof sl.jobs.getOwnedJob
    expect((await findOwnedJob(sl, 42n, 'eggmaple.gm')).building).toBe(1001)
    await expect(findOwnedJob(sl, 43n, 'eggmaple.gm')).rejects.toThrow(
        "craft job 43 is not one of eggmaple.gm's jobs."
    )
})

test('assertClaimable passes a finished job and names the finish time of an unfinished one', () => {
    const job = {...JOB, completesAt: new Date('2026-09-26T16:58:51Z')} as OwnedJob
    expect(() => assertClaimable(job, new Date('2026-09-26T16:58:51Z'))).not.toThrow()
    expect(() => assertClaimable(job, new Date('2026-09-26T16:58:12Z'))).toThrow(
        'craft job 42 finishes at 2026-09-26 16:58:51 UTC, in 39s.'
    )
})

test('resolveAutoClaimShuttledBy asks the SDK for claim options and returns the auto pick', async () => {
    const sl = getLocalShipload()
    const fetchRow = async (id: bigint | number) => {
        if (String(id) !== '1001') throw new Error(`unexpected fetchRow(${id})`)
        return {
            id: 1001,
            owner: 'eon.shipload',
            kind: 'workshop',
            item_id: 1,
            coordinates: {x: 0, y: 0},
        } as unknown as ServerTypes.entity_row
    }
    sl.entities.getEntities = (async () => []) as typeof sl.entities.getEntities
    sl.influence.getCivicOwner = (async () =>
        Name.from('eon.shipload')) as typeof sl.influence.getCivicOwner
    let claimReq: unknown
    sl.shuttle.claim = (async (req: unknown) => {
        claimReq = req
        return {
            options: [],
            auto: {shuttledBy: '900', mode: 'bays', hostId: '900', laneKey: 0, duration: 10},
        }
    }) as typeof sl.shuttle.claim
    const shuttledBy = await resolveAutoClaimShuttledBy(
        sl,
        {entityType: 'ship', entityId: 1003n},
        JOB,
        [],
        'eggmaple.gm',
        fetchRow
    )
    expect(shuttledBy).toBe(900n)
    expect(claimReq).toMatchObject({jobId: 42, shipId: 1003n})
})

test('resolveAutoClaimShuttledBy explains it when nothing can shuttle the claim', async () => {
    const sl = getLocalShipload()
    const fetchRow = async () =>
        ({
            id: 1001,
            owner: 'eon.shipload',
            kind: 'workshop',
            item_id: 1,
            coordinates: {x: 0, y: 0},
        }) as never
    sl.entities.getEntities = (async () => []) as typeof sl.entities.getEntities
    sl.influence.getCivicOwner = (async () =>
        Name.from('eon.shipload')) as typeof sl.influence.getCivicOwner
    sl.shuttle.claim = (async () => ({
        options: [],
        blocked: {code: 'not-ready', reason: 'job is not complete'},
    })) as typeof sl.shuttle.claim
    await expect(
        resolveAutoClaimShuttledBy(
            sl,
            {entityType: 'ship', entityId: 1003n},
            JOB,
            [],
            'eggmaple.gm',
            fetchRow
        )
    ).rejects.toThrow('job is not complete')
})

test('selectClaimJobs keeps owned finished jobs at the projected location in uint64 order', () => {
    const now = new Date('2026-09-26T16:00:00Z')
    const job = (id: bigint, overrides = {}) => ({
        id,
        owner: 'alice',
        completesAt: now,
        workshopId: 1n,
        coords: {x: 2n, y: 3n},
        ...overrides,
    })
    const jobs = [
        job(9007199254740994n),
        job(9007199254740993n),
        job(1n, {owner: 'bob'}),
        job(2n, {completesAt: new Date(now.getTime() + 1)}),
        job(3n, {coords: {x: 3n, y: 3n}}),
        job(4n, {workshopId: 2n}),
    ]
    expect(selectClaimJobs(jobs, 'alice', now, {x: 2n, y: 3n}, 1n).map((j) => j.id)).toEqual([
        9007199254740993n,
        9007199254740994n,
    ])
})

test('claimcraft validates job, all, workshop and auto choices', () => {
    expect(() => validateClaimOptions(undefined, {})).toThrow('Provide a job id or --all')
    expect(() => validateClaimOptions(1n, {all: true})).toThrow(
        'cannot combine a job id with --all'
    )
    expect(() => validateClaimOptions(1n, {workshop: 2n})).toThrow('--workshop requires --all')
    expect(() => validateClaimOptions(undefined, {all: true, shuttledBy: 'auto'})).toThrow(
        '--shuttled-by auto cannot be used with --all'
    )
    expect(() => validateClaimOptions(undefined, {all: true, workshop: 2n})).not.toThrow()
})

test('loadClaimJobs reads discovered Workshops and keeps full-width IDs', async () => {
    const row = {
        id: '9007199254740993',
        building: '100',
        owner: 'alice',
        ship_id: '9007199254740995',
        coords: {x: '2', y: '3'},
        completes_at: {toDate: () => new Date(0)},
        deposited: true,
        recipe_id: 1,
        quantity: 1,
    } as never
    const calls: bigint[] = []
    const jobs = await loadClaimJobs(
        7n,
        'alice',
        undefined,
        {
            snapshot: async () => ({coordinates: {x: 2n, y: 3n}}),
            workshops: async () => [100n],
            jobs: async (id) => {
                calls.push(id)
                return [row]
            },
        },
        new Date(1)
    )
    expect(calls).toEqual([100n])
    expect(jobs.map((j) => [j.id, j.shipId])).toEqual([[9007199254740993n, 9007199254740995n]])
})

test('loadClaimJobs reports a missing Workshop and honors an explicit Workshop', async () => {
    const deps = {
        snapshot: async () => ({coordinates: {x: 0n, y: 0n}}),
        workshops: async () => [] as bigint[],
        jobs: async () => [],
    }
    await expect(loadClaimJobs(7n, 'alice', undefined, deps)).rejects.toThrow(
        "No Workshop at ship 7's location; pass --workshop"
    )
    expect(await loadClaimJobs(7n, 'alice', 5n, deps)).toEqual([])
})

async function exerciseClaimAll(
    opts: {
        refuse?: bigint
        network?: boolean
        empty?: boolean
        landed?: bigint[]
        unlanded?: bigint
        moveAfter?: number
        removeAfter?: bigint
        replaceItem?: bigint
        replaceTime?: bigint
        replaceSender?: bigint
        replaceQuantity?: bigint
        json?: boolean
        notFound?: bigint
        waitOnError?: boolean
        emptyDetails?: boolean
        rpc?: 'assert' | 'gateway' | 'empty' | 'resource'
    } = {}
) {
    const sl = getLocalShipload()
    const remaining = new Set(Array.from({length: 12}, (_, i) => BigInt(i + 1)))
    if (opts.empty) remaining.clear()
    const calls: bigint[][] = []
    const actionNames: string[][] = []
    const holderReads: bigint[] = []
    const reads: string[] = []
    const output: string[] = []
    let successes = 0
    let waits = 0
    const row = (id: bigint) =>
        ({
            id: String(id),
            building: '100',
            owner: 'alice',
            ship_id: successes && id === opts.replaceSender ? '8' : '7',
            coords: {x: '2', y: '3'},
            completes_at: {toDate: () => new Date(successes && id === opts.replaceTime ? 1000 : 0)},
            deposited: id !== opts.unlanded && !opts.landed?.includes(id),
            recipe_id: successes && id === opts.replaceItem ? 2 : 1,
            quantity: successes && id === opts.replaceQuantity ? 2 : 1,
        }) as never
    const loader = {
        snapshot: async () => {
            reads.push('ship')
            return {
                coordinates: {
                    x: opts.moveAfter !== undefined && successes >= opts.moveAfter ? 4n : 2n,
                    y: 3n,
                },
            }
        },
        workshops: async () => {
            reads.push('workshops')
            return [100n]
        },
        jobs: async () => {
            reads.push('jobs')
            return [...remaining].map(row)
        },
    }
    const rpcFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input)
        if (url.endsWith('/get_info'))
            return Response.json({
                server_version: 'test',
                chain_id: String(chain.id),
                head_block_num: 10,
                last_irreversible_block_num: 9,
                last_irreversible_block_id: '0'.repeat(64),
                head_block_id: '0'.repeat(64),
                head_block_time: '2026-01-01T00:00:00.000',
                head_block_producer: 'eosio',
                virtual_block_cpu_limit: '100000',
                virtual_block_net_limit: '100000',
                block_cpu_limit: '100000',
                block_net_limit: '100000',
            })
        if (url.endsWith('/send_transaction2')) {
            const body = JSON.parse(String(init?.body))
            const trx = PackedTransaction.from(body.transaction).getTransaction()
            const ids = trx.actions
                .filter((a) => String(a.name) === 'claimcraft')
                .map((a) =>
                    BigInt(String((a.decodeData(sl.server.abi) as {job_id: unknown}).job_id))
                )
            calls.push(ids)
            if (opts.rpc === 'gateway') return new Response('Gateway Timeout', {status: 504})
            if (opts.rpc === 'resource')
                return Response.json({
                    processed: {
                        except: {
                            code: 3080004,
                            name: 'tx_cpu_usage_exceeded',
                            message: 'CPU exceeded',
                            stack: [
                                {format: 'tx_cpu_usage_exceeded: transaction CPU limit exceeded'},
                            ],
                        },
                    },
                })
            if (opts.rpc === 'empty')
                return Response.json({
                    processed: {
                        except: {
                            code: 3050003,
                            name: 'eosio_assert_message_exception',
                            message: 'assertion failure',
                            stack: [],
                        },
                    },
                })
            if (ids.includes(4n))
                return Response.json({
                    processed: {
                        except: {
                            code: 3050003,
                            name: 'eosio_assert_message_exception',
                            message: 'assertion failure',
                            stack: [{format: 'assertion failure with message: no capacity'}],
                        },
                    },
                })
            for (const id of ids) remaining.delete(id)
            successes++
            return Response.json({transaction_id: '1'.repeat(64), processed: {action_traces: []}})
        }
        throw new Error(`unexpected RPC ${url}`)
    }
    const rpcSession = opts.rpc
        ? new Session(
              {
                  chain,
                  actor: 'alice',
                  permission: 'active',
                  walletPlugin: new WalletPluginPrivateKey(PrivateKey.generate('K1')),
              },
              {fetch: rpcFetch, abis: [{account: sl.server.account, abi: sl.server.abi}]}
          )
        : undefined
    const mocks = [
        spyOn(claimAllServices, 'shipload').mockResolvedValue(sl),
        spyOn(claimAllServices, 'account').mockReturnValue('alice'),
        spyOn(claimAllServices, 'loader').mockReturnValue(loader),
        spyOn(claimAllServices, 'deposit').mockImplementation(async (job, action) =>
            opts.landed?.includes(job.id)
                ? {actions: [sl.actions.resolve(7n), action], resolved: ['ship 7']}
                : {actions: [action], resolved: []}
        ),
        spyOn(claimAllServices, 'holderRemaining').mockImplementation(async (id) => {
            holderReads.push(id)
            return Number(id)
        }),
        spyOn(claimAllServices, 'wait').mockImplementation(async () => {
            waits++
        }),
        spyOn(claimAllServices, 'send').mockImplementation(async (actions) => {
            actionNames.push(actions.map((action) => String(action.name)))
            if (rpcSession) {
                const result = await rpcSession.transact({actions}, {awaitIrreversible: true})
                return {txid: String(result.response?.transaction_id), returns: []}
            }
            const ids = actions
                .filter((a) => String(a.name) === 'claimcraft')
                .map((a) =>
                    BigInt(String((a.decodeData(sl.server.abi) as {job_id: unknown}).job_id))
                )
            calls.push(ids)
            if (opts.network || (opts.waitOnError && successes))
                throw new Error('Error: network down')
            if (opts.emptyDetails)
                throw new TypeError("Cannot read properties of undefined (reading 'message')")
            if (opts.notFound && ids.includes(opts.notFound))
                throw new Error('assertion failure with message: craft job not found')
            if (opts.refuse && ids.includes(opts.refuse))
                throw new Error('assertion failure with message: no capacity')
            for (const id of ids) remaining.delete(id)
            successes++
            if (opts.removeAfter !== undefined) remaining.delete(opts.removeAfter)
            return {
                txid: 'tx',
                returns: ids.map((id) => ({
                    entities: [
                        {
                            entity_id: String(id % 2n ? 90 : 91),
                            entity_type: 'depot',
                            task_count: 1,
                            schedule_started: '2026-01-01T00:00:00.000',
                        },
                    ],
                })),
            }
        }),
        spyOn(console, 'log').mockImplementation((...args) => {
            output.push(args.map(String).join(' '))
        }),
    ]
    const priorExit = process.exitCode
    let exitCode: number | string | undefined
    try {
        await SUBCOMMAND.build({entityType: 'ship', entityId: 7n}).parseAsync(
            opts.waitOnError ? ['--all', '--wait'] : opts.json ? ['--all', '--json'] : ['--all'],
            {
                from: 'user',
            }
        )
        exitCode = process.exitCode
    } finally {
        for (const mock of mocks) mock.mockRestore()
        process.exitCode = priorExit ?? 0
    }
    return {calls, reads, actionNames, holderReads, waits, exitCode, output: output.join('\n')}
}

test('command bisects a plain WharfKit assertion and continues with remaining jobs', async () => {
    const {calls, reads, output} = await exerciseClaimAll({refuse: 4n})
    expect(calls).toEqual([
        [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n],
        [1n, 2n, 3n, 4n, 5n],
        [1n, 2n],
        [3n, 4n, 5n],
        [3n],
        [4n, 5n],
        [4n],
        [5n],
        [6n, 7n, 8n, 9n, 10n],
        [11n, 12n],
    ])
    expect(reads).toEqual([
        'ship',
        'workshops',
        'jobs',
        ...Array.from({length: 20}, () => ['ship', 'jobs']).flat(),
    ])
    expect(output).toContain('Job 4: skipped, no capacity')
    expect(output).toContain('Claimed 11, skipped 1')
    expect(output).toContain(
        `Job 1: ${formatItem(1)}, pickup queued, depot 90 queue ends in 1m 30s`
    )
    expect(output).toContain('depot 90 queue ends in 1m 30s')
    expect(output).toContain('depot 91 queue ends in 1m 31s')
})

test('command stops after an ambiguous network submission', async () => {
    const {calls, output} = await exerciseClaimAll({network: true})
    expect(calls).toEqual([[1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n]])
    expect(output).toContain('Unconfirmed, check workshop show: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10')
    expect(output).toContain('Remaining jobs: 11, 12')
})

test('command skips an unlanded deposit and submits the other jobs', async () => {
    const {calls, output} = await exerciseClaimAll({unlanded: 4n})
    expect(calls).toEqual([
        [1n, 2n, 3n, 5n, 6n, 7n, 8n, 9n, 10n],
        [11n, 12n],
    ])
    expect(output).toContain(
        "Job 4: skipped, craft job 4's materials have not reached Workshop 100 yet"
    )
    expect(output).toContain('Claimed 11, skipped 1')
})

test('command stops when the ship leaves after a successful transaction', async () => {
    const {calls, output} = await exerciseClaimAll({moveAfter: 1})
    expect(calls).toEqual([[1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n]])
    expect(output).toContain('ship 7 has left the Workshop')
    expect(output).toContain('Remaining jobs: 11, 12')
})

test('command drops jobs that disappear after a transaction', async () => {
    const {calls, output} = await exerciseClaimAll({removeAfter: 11n})
    expect(calls).toEqual([[1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n], [12n]])
    expect(output).toContain('No longer available: 11')
})

test('classifyClaimError distinguishes assertion, resource and transport errors', () => {
    expect(
        classifyClaimError(
            new Error('assertion failure with message: cargo capacity would be exceeded')
        )
    ).toBe('contract')
    expect(
        classifyClaimError(new Error('tx_cpu_usage_exceeded: transaction exceeded CPU usage'))
    ).toBe('resource')
    expect(classifyClaimError(new Error('net limit exceeded'))).toBe('resource')
    expect(classifyClaimError(new Error('deadline exceeded'))).toBe('resource')
    expect(classifyClaimError(new Error('3080004'))).toBe('resource')
    expect(classifyClaimError(new Error('Error: network down'))).toBe('other')
    expect(classifyClaimError(new Error('Error: request timeout'))).toBe('other')
    expect(classifyClaimError(new Error('missing required authority'))).toBe('other')
})

test('command splits resource refusals and stops at a single job', async () => {
    const {calls, output} = await exerciseClaimAll({rpc: 'resource'})
    expect(calls).toEqual([
        [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n],
        [1n, 2n, 3n, 4n, 5n],
        [1n, 2n],
        [1n],
    ])
    expect(output).toContain('Remaining jobs: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12')
    expect(output).not.toContain('Unconfirmed,')
})

test('command sends nothing when there are no ready jobs', async () => {
    const {calls, output} = await exerciseClaimAll({empty: true})
    expect(calls).toEqual([])
    expect(output).toContain('No ready craft jobs at this location.')
})

test('command deduplicates shared landed deposit resolves', async () => {
    const {calls, actionNames} = await exerciseClaimAll({landed: [4n, 5n]})
    expect(calls[0]).toEqual([1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n])
    expect(actionNames[0]).toEqual(['resolve', ...Array(10).fill('claimcraft')])
})

test('a replaced job id is dropped when its item or completion time changes', async () => {
    for (const change of [
        {replaceItem: 11n},
        {replaceTime: 11n},
        {replaceSender: 11n},
        {replaceQuantity: 11n},
    ]) {
        const {calls, output} = await exerciseClaimAll(change)
        expect(calls.at(-1)).toEqual([12n])
        expect(output).toContain('No longer available: 11')
    }
})

test('a missing job refusal is reported as already claimed or removed', async () => {
    const {output} = await exerciseClaimAll({notFound: 4n})
    expect(output).toContain('Job 4: already claimed or removed')
    expect(output).not.toContain('Job 4: skipped')
})

test('an empty-details TypeError stops with unconfirmed jobs', async () => {
    const {calls, output} = await exerciseClaimAll({emptyDetails: true})
    expect(calls).toHaveLength(1)
    expect(output).toContain('Unconfirmed, check workshop show: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10')
})

test('wait still runs after confirmed claims and a later failure', async () => {
    const {calls, waits, exitCode, output} = await exerciseClaimAll({waitOnError: true})
    expect(calls).toHaveLength(2)
    expect(waits).toBe(1)
    expect(exitCode).toBe(2)
    expect(output).toContain('Claimed 10')
    expect(output).toContain('Stopped:')
})

test('real Session failure traces drive bisection', async () => {
    const {calls, output} = await exerciseClaimAll({rpc: 'assert'})
    expect(calls).toEqual([
        [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n],
        [1n, 2n, 3n, 4n, 5n],
        [1n, 2n],
        [3n, 4n, 5n],
        [3n],
        [4n, 5n],
        [4n],
        [5n],
        [6n, 7n, 8n, 9n, 10n],
        [11n, 12n],
    ])
    expect(output).toContain('Job 4: skipped, no capacity')
    expect(output).toContain('Claimed 11, skipped 1')
})

test('real Session gateway timeout stops after one submission', async () => {
    const {calls, output} = await exerciseClaimAll({rpc: 'gateway'})
    expect(calls).toEqual([[1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n]])
    expect(output).toContain('Unconfirmed, check workshop show: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10')
})

test('real Session with an empty failure trace stops as unconfirmed', async () => {
    const {calls, output} = await exerciseClaimAll({rpc: 'empty'})
    expect(calls).toEqual([[1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n]])
    expect(output).toContain('Unconfirmed, check workshop show: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10')
})

test('totals include already removed and gone jobs in text and JSON', async () => {
    const missing = await exerciseClaimAll({notFound: 4n})
    expect(missing.output).toContain('already claimed or removed 1')
    const gone = await exerciseClaimAll({removeAfter: 11n})
    expect(gone.output).toContain('gone 1')
    const missingJson = JSON.parse((await exerciseClaimAll({notFound: 4n, json: true})).output)
    expect(missingJson.totals).toMatchObject({alreadyRemoved: 1, gone: 0})
    const goneJson = JSON.parse((await exerciseClaimAll({removeAfter: 11n, json: true})).output)
    expect(goneJson.totals).toMatchObject({alreadyRemoved: 0, gone: 1})
})

test('each transaction reads each task holder once', async () => {
    const {holderReads} = await exerciseClaimAll()
    expect(holderReads).toEqual([90n, 91n, 90n, 91n])
})

test('JSON output retains each claimed job item and holder', async () => {
    const result = JSON.parse((await exerciseClaimAll({json: true})).output)
    expect(result.transactions[0].jobs[0]).toEqual({
        id: '1',
        item: formatItem(1),
        holders: [{id: '90', type: 'depot', queueSeconds: 90}],
    })
})
