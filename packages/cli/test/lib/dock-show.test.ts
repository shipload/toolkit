import {expect, test} from 'bun:test'
import {entityShowJson, fetchDockJobs} from '../../src/commands/query/entity'

const info = {id: 42, owner: 'alice', holds: [{kind: 6, counterpart: {entity_type: 'builddock', entity_id: 2}}]} as never
const job = {id: 33, building: 2, targetId: 42, owner: 'alice', startsAt: new Date('2026-01-01T13:36:00Z'), completesAt: new Date('2026-01-01T17:01:00Z'), deposited: false} as never

test('dock job details are included in JSON', async () => {
    const jobs = await fetchDockJobs(info, async () => [job])
    expect(JSON.parse(entityShowJson(info, jobs)).holds[0].dock_upgrade).toEqual({job_id: 33, starts_at: '2026-01-01T13:36:00.000Z', completes_at: '2026-01-01T17:01:00.000Z', deposited: false})
})

test('failed dock job reads leave the hold unchanged', async () => {
    const jobs = await fetchDockJobs(info, async () => {throw new Error('unavailable')})
    expect(JSON.parse(entityShowJson(info, jobs)).holds[0].dock_upgrade).toBeUndefined()
})

test('duplicate dock holds share one job read', async () => {
    let reads = 0
    const duplicated = {...(info as object), holds: [{kind: 6, counterpart: {entity_type: 'builddock', entity_id: 2}}, {kind: 6, counterpart: {entity_type: 'builddock', entity_id: 2}}]} as never
    const jobs = await fetchDockJobs(duplicated, async () => {reads++; return [job]})
    expect(jobs.size).toBe(1)
    expect(reads).toBe(1)
})

test('only transfer hold counterparts are read and duplicate references are deduplicated', async () => {
    const {fetchHoldCounterparts} = await import('../../src/commands/query/entity')
    const reads: bigint[] = []
    const entity = {holds: [
        {kind: 6, counterpart: {entity_type: 'builddock', entity_id: 2}},
        {kind: 1, counterpart: {entity_type: 'ship', entity_id: 3}},
        {kind: 1, counterpart: {entity_type: 'ship', entity_id: 3}},
        {kind: 4, counterpart: {entity_type: 'ship', entity_id: 4}},
    ]} as never
    await fetchHoldCounterparts(entity, async (id) => {reads.push(id); return {} as never})
    expect(reads).toEqual([3n])
})

test('dock jobs and counterpart reads start in parallel', async () => {
    const {fetchShowHolds} = await import('../../src/commands/query/entity')
    const started: string[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => {release = resolve})
    const entity = {id: 42, owner: 'alice', holds: [
        {kind: 6, counterpart: {entity_type: 'builddock', entity_id: 2}},
        {kind: 1, counterpart: {entity_type: 'ship', entity_id: 3}},
    ]} as never
    const pending = fetchShowHolds(entity, false, async () => {started.push('jobs'); await gate; return [job]}, async () => {started.push('counterpart'); await gate; return {} as never})
    expect(started.sort()).toEqual(['counterpart', 'jobs'])
    release()
    await pending
})
