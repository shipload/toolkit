import type {Command} from 'commander'
import {schedule} from '@shipload/sdk'
import {ALL_ENTITY_TYPES, type EntityTypeName} from '../../lib/args'
import {getShipload, server} from '../../lib/client'
import {transact, type TransactResult} from '../../lib/session'
import type {Action} from '@wharfkit/antelope'

interface DrainOptions {
    dryRun?: boolean
}

interface ScheduledRow {
    id: {toString(): string}
    kind?: {toString(): string}
    lanes?: unknown[]
    schedule?: {tasks?: unknown[]}
}

interface DrainDependencies {
    rows: () => Promise<ScheduledRow[]>
    resolve: (id: bigint) => Action
    submit: (action: Action, description: string) => Promise<TransactResult>
}

export async function runDrainSchedules(
    options: DrainOptions,
    deps?: DrainDependencies
): Promise<void> {
    const shipload = deps ? null : await getShipload()
    const runtime = deps ?? {
        rows: async () => (await server.table('entity').all()) as unknown as ScheduledRow[],
        resolve: (id: bigint) => shipload!.actions.resolve(id),
        submit: (action: Action, description: string) => transact({action}, {description}),
    }
    const refusals = new Map<string, {type: EntityTypeName; id: bigint; reason: string}>()
    let totalDrained = 0
    let pass = 0

    while (true) {
        pass++
        console.log(`pass ${pass}`)
        const stuck = refusals
        let progressedThisPass = false
        let totalOpenSchedules = 0

        const entityRows = await runtime.rows()
        const allRows: Array<{row: ScheduledRow; type: EntityTypeName}> = entityRows.map((row) => ({
            row,
            type: (row.kind?.toString() ?? 'ship') as EntityTypeName,
        }))

        for (const {row, type} of allRows) {
            const lanes = schedule.getLanes(row as Parameters<typeof schedule.getLanes>[0])
            const taskCount = lanes.reduce((n, l) => n + l.schedule.tasks.length, 0)
            if (taskCount === 0) continue
            totalOpenSchedules++
            const id = BigInt(row.id.toString())
            if (options.dryRun) {
                for (const l of lanes) {
                    if (l.schedule.tasks.length > 0) {
                        console.log(
                            `  ${type}:${id} lane ${l.laneKey} has ${l.schedule.tasks.length} task(s)`
                        )
                    }
                }
                continue
            }
            if (stuck.has(`${type}:${id}`)) continue
            try {
                const action = runtime.resolve(id)
                const result = await runtime.submit(action, `resolve ${type}:${id}`)
                if (result.status === 'handed-off') {
                    console.log('Signing handoff requested; stopping the drain.')
                    return
                }
                if (result.status === 'refused') {
                    stuck.set(`${type}:${id}`, {type, id, reason: 'transaction refused'})
                    continue
                }
                totalDrained++
                progressedThisPass = true
            } catch (err) {
                const reason = err instanceof Error ? err.message : String(err)
                stuck.set(`${type}:${id}`, {type, id, reason})
            }
        }

        if (options.dryRun) {
            console.log(
                `\nFound ${totalOpenSchedules} entity(ies) with open schedules across ${ALL_ENTITY_TYPES.join('/')}.`
            )
            break
        }
        if (totalOpenSchedules === 0) {
            console.log('  no entities with open schedules.')
            break
        }
        if (!progressedThisPass) {
            console.log('\nStuck entities (could not resolve):')
            for (const s of stuck.values()) console.log(`  ${s.type}:${s.id} — ${s.reason}`)
            console.log(
                '\nWait for these to become resolvable (e.g., timed travel tasks complete) or investigate.'
            )
            break
        }
    }

    if (!options.dryRun) {
        console.log(`\nTotal resolves: ${totalDrained} across ${pass} pass(es).`)
    }
}

export function registerSubcommand(parent: Command): void {
    parent
        .command('drain-schedules')
        .description('Resolve every entity with an open schedule, until all schedules are empty')
        .addHelpText(
            'before',
            'Operator-only. Use before a contract redeploy that breaks task serialization. ' +
                'Iterates the entity table and calls `resolve` on each entity ' +
                'whose schedule has open tasks, until all schedules are empty or no further progress is possible.\n'
        )
        .option('--dry-run', 'list entities with open schedules without resolving')
        .action(async (opts: DrainOptions) => {
            await runDrainSchedules(opts)
        })
}
