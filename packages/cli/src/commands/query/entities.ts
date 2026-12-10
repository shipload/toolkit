import type {Command} from 'commander'
import {
    computeEntitySheet,
    type EntitySheet,
    entitySheetInput,
    FIGURE_SECTION_LABELS,
    type FigureSectionKey,
    schedule,
    type ServerTypes,
} from '@shipload/sdk'
import {ALL_ENTITY_TYPES, type EntityTypeName, parseEntityType, parseUint32} from '../../lib/args'
import {getShipload} from '../../lib/client'
import {renderEntityFull, slotTypeLabel} from '../../lib/entity-header'
import {moduleDisplay, slotOutputPct} from '../../lib/figures'
import {type SlotUpgrade, slotUpgrades} from '../../lib/upgrade-hints'
import {
    formatCargoUsage,
    formatCoordinatePair,
    formatDuration,
    formatOutput,
    formatTimeUTC,
} from '../../lib/format'
import {getAccountName} from '../../lib/session'
import {
    completedCount,
    type EntitySnapshot,
    getEntitiesSnapshot,
    getEntityInfos,
    pendingTaskCount,
} from '../../lib/snapshot'

interface ListOptions {
    full?: boolean
    capabilities?: boolean
    json?: boolean
    all?: boolean
    limit?: number
}

const CAPABILITIES_HELP =
    'one row per entity: hull, slot output, speed, energy, hold and work rates (--json adds per-slot figures)'

export interface EntitySummary {
    type: string
    id: number
    owner: string
    entity_name: string
    coordinates: {x: number; y: number}
    is_idle: boolean
    resolved_count: number
    pending_count: number
    cargomass: number
    capacity?: number
    idle_at: string | null
}

export function summarizeSnapshot(s: EntitySnapshot, now: Date = new Date()): EntitySummary {
    const idleAt = schedule.entityIdleAt(s, now)
    return {
        type: String(s.type),
        id: Number(s.id),
        owner: s.owner,
        entity_name: s.entity_name,
        coordinates: {x: Number(s.coordinates.x), y: Number(s.coordinates.y)},
        is_idle: s.is_idle,
        resolved_count: completedCount(s, now),
        pending_count: pendingTaskCount(s, now),
        cargomass: Number(s.cargomass),
        capacity: s.capacity != null ? Number(s.capacity) : undefined,
        idle_at: idleAt ? idleAt.toISOString() : null,
    }
}

const COL = {type: 10, id: 4, name: 20, status: 6, location: 12, cargo: 22, idleAt: 26}

function formatTasks(r: EntitySummary): string {
    const parts: string[] = []
    if (r.pending_count > 0) parts.push(`${r.pending_count} pending`)
    if (r.resolved_count > 0) parts.push(`${r.resolved_count} to resolve`)
    return parts.length > 0 ? parts.join(' · ') : '—'
}

function formatIdleAt(idleAt: string | null | undefined, now: Date): string {
    if (!idleAt) return '—'
    const at = new Date(idleAt)
    const secs = Math.round((at.getTime() - now.getTime()) / 1000)
    return secs > 0 ? `${formatTimeUTC(at)} (in ${formatDuration(secs)})` : '—'
}

export function renderSummaries(
    owner: string,
    rows: EntitySummary[],
    now: Date = new Date()
): string {
    const header = `Entities for ${owner} (${rows.length}):`
    if (rows.length === 0) return header

    const colHeader =
        '  ' +
        [
            'TYPE'.padEnd(COL.type),
            'ID'.padStart(COL.id),
            'NAME'.padEnd(COL.name),
            'STATUS'.padEnd(COL.status),
            'LOCATION'.padEnd(COL.location),
            'CARGO'.padEnd(COL.cargo),
            'IDLE AT'.padEnd(COL.idleAt),
            'TASKS',
        ].join('   ')

    const lines = [header, '', colHeader]

    for (const r of rows) {
        lines.push(
            '  ' +
                [
                    String(r.type).padEnd(COL.type),
                    String(r.id).padStart(COL.id),
                    (r.entity_name || '—').padEnd(COL.name),
                    (r.is_idle ? 'idle' : 'busy').padEnd(COL.status),
                    (r.coordinates ? formatCoordinatePair(r.coordinates) : '—').padEnd(
                        COL.location
                    ),
                    (r.cargomass != null ? formatCargoUsage(r.cargomass, r.capacity) : '—').padEnd(
                        COL.cargo
                    ),
                    formatIdleAt(r.idle_at, now).padEnd(COL.idleAt),
                    formatTasks(r),
                ].join('   ')
        )
    }

    return lines.join('\n')
}

export function renderFull(owner: string, rows: ServerTypes.entity_info[]): string {
    const header = `Entities for ${owner} (${rows.length}):`
    if (rows.length === 0) return header
    return [header, ...rows.map((r) => renderEntityFull(r))].join('\n\n')
}

export interface CapabilityFigure {
    value: number
    unit: string
    number: string
    text: string
    slots?: {slot: number; output_pct?: number; value: number; text: string}[]
}

export interface CapabilitySlot {
    index: number
    accepts: string
    item_id?: number
    module?: string
    stats?: string
    output_pct: number
}

export interface CapabilityRow {
    type: string
    id: number
    entity_name: string
    hull: {item_id: number; name: string} | null
    coordinates: {x: number; y: number}
    slots: CapabilitySlot[]
    figures: Record<string, Record<string, CapabilityFigure>>
    upgrades: SlotUpgrade[]
}

function sheetFigures(entity: ServerTypes.entity_info): CapabilityRow['figures'] {
    const figures: CapabilityRow['figures'] = {}
    let sheet: EntitySheet
    try {
        sheet = computeEntitySheet(entitySheetInput(entity))
    } catch {
        return figures
    }
    for (const section of sheet.sections) {
        const rows: Record<string, CapabilityFigure> = {}
        for (const r of section.rows) {
            const fig: CapabilityFigure = {
                value: r.value,
                unit: r.unit,
                number: r.number,
                text: r.text,
            }
            const perSlot = (r.breakdown ?? []).filter((l) => l.slotIndex !== undefined)
            if (perSlot.length > 0) {
                fig.slots = perSlot.map((l) => ({
                    slot: l.slotIndex as number,
                    output_pct: l.outputPct,
                    value: l.value,
                    text: l.text,
                }))
            }
            rows[r.key] = fig
        }
        figures[section.key] = rows
    }
    return figures
}

export function capabilityRow(entity: ServerTypes.entity_info): CapabilityRow {
    const hullItem = Number(entity.item_id ?? 0)
    const slots = (entity.modules ?? []).map((m, index): CapabilitySlot => {
        const slot: CapabilitySlot = {
            index,
            accepts: slotTypeLabel(Number(m.type)),
            output_pct: slotOutputPct(hullItem, index),
        }
        if (m.installed) {
            slot.item_id = Number(m.installed.item_id)
            slot.module = moduleDisplay(slot.item_id)
            slot.stats = String(m.installed.stats)
        }
        return slot
    })
    return {
        type: String(entity.type),
        id: Number(entity.id),
        entity_name: entity.entity_name,
        hull: hullItem ? {item_id: hullItem, name: moduleDisplay(hullItem)} : null,
        coordinates: {x: Number(entity.coordinates.x), y: Number(entity.coordinates.y)},
        slots,
        figures: sheetFigures(entity),
        upgrades: slotUpgrades(entity),
    }
}

const NON_WORK_SECTIONS = new Set(['movement', 'mass', 'energy', 'storage'])

function workCell(r: CapabilityRow): string {
    const parts: string[] = []
    for (const [key, rows] of Object.entries(r.figures)) {
        if (NON_WORK_SECTIONS.has(key)) continue
        if (key === 'gathering') {
            const depth = rows.depth ? ` to ${rows.depth.text}` : ''
            parts.push(`gathering ${rows.yield?.text ?? '—'}${depth}`)
            continue
        }
        const first = Object.values(rows)[0]
        if (first)
            parts.push(
                `${FIGURE_SECTION_LABELS[key as FigureSectionKey].toLowerCase()} ${first.text}`
            )
    }
    return parts.length > 0 ? parts.join(' · ') : '—'
}

function energyCell(r: CapabilityRow): string {
    const e = r.figures.energy
    if (!e?.capacity) return '—'
    const recharge = e.recharge ? ` (+${e.recharge.number}/min)` : ''
    return `${e.capacity.text}${recharge}`
}

function upgradeCell(r: CapabilityRow): string {
    const [first, ...rest] = r.upgrades
    if (!first) return '—'
    const top = first.slots[0]
    const more = rest.length > 0 ? ` +${rest.length}` : ''
    return `${first.name} ${first.item_id} (#${top.slot} ${top.from_pct}% → ${top.to_pct}%)${more}`
}

function modulesCell(r: CapabilityRow): string {
    if (r.slots.length === 0) return '—'
    return r.slots
        .map((s) => (s.module ? `${s.module} ${s.output_pct}%` : `(empty ${s.accepts})`))
        .join(', ')
}

export function renderCapabilities(owner: string, rows: CapabilityRow[]): string {
    const header = `Capabilities for ${owner} (${rows.length}):`
    if (rows.length === 0) return header
    const table = rows.map((r) => [
        String(r.id),
        r.hull?.name ?? r.type,
        r.figures.movement?.speed?.text ?? '—',
        energyCell(r),
        r.figures.energy?.range?.text ?? '—',
        r.figures.storage?.capacity?.text ?? '—',
        workCell(r),
        upgradeCell(r),
        modulesCell(r),
    ])
    const heads = ['ID', 'HULL', 'SPEED', 'ENERGY', 'RANGE', 'HOLD', 'WORK', 'UPGRADE', 'MODULES']
    const widths = heads.map((h, i) => Math.max(h.length, ...table.map((row) => row[i].length)))
    const line = (cells: string[]) =>
        '  ' +
        cells
            .map((c, i) =>
                i === 0 ? c.padStart(widths[i]) : i === cells.length - 1 ? c : c.padEnd(widths[i])
            )
            .join('   ')
    return [header, '', line(heads), ...table.map(line)].join('\n')
}

interface GlobalEntityLine {
    id: string
    kind: string
    owner: string
    entity_name: string
    coord: string
}

function toGlobalLine(e: ServerTypes.entity_row): GlobalEntityLine {
    const z = e.coordinates.z?.toNumber()
    const coord =
        z === undefined
            ? `${e.coordinates.x},${e.coordinates.y}`
            : `${e.coordinates.x},${e.coordinates.y},${z}`
    return {
        id: String(e.id),
        kind: e.kind.toString(),
        owner: e.owner.toString(),
        entity_name: e.name,
        coord,
    }
}

const GCOL = {id: 5, kind: 10, owner: 13, name: 20}

export function renderGlobal(lines: GlobalEntityLine[], limit?: number): string {
    const header = `All entities (${lines.length}):`
    if (lines.length === 0) return header
    const shown = limit && lines.length > limit ? lines.slice(0, limit) : lines
    const colHeader =
        '  ' +
        [
            'ID'.padStart(GCOL.id),
            'TYPE'.padEnd(GCOL.kind),
            'OWNER'.padEnd(GCOL.owner),
            'NAME'.padEnd(GCOL.name),
            'COORD',
        ].join('   ')
    const out = [header, '', colHeader]
    for (const l of shown) {
        out.push(
            '  ' +
                [
                    l.id.padStart(GCOL.id),
                    l.kind.padEnd(GCOL.kind),
                    l.owner.padEnd(GCOL.owner),
                    (l.entity_name || '—').padEnd(GCOL.name),
                    l.coord,
                ].join('   ')
        )
    }
    if (shown.length < lines.length) {
        out.push('', `  … ${lines.length - shown.length} more (use --json for the full set)`)
    }
    return out.join('\n')
}

async function runAllEntities(
    type: EntityTypeName | undefined,
    options: {json?: boolean; limit?: number}
): Promise<void> {
    const shipload = await getShipload()
    const rows = await shipload.entities.getAllEntities(type)
    const lines = rows.map(toGlobalLine)
    console.log(
        formatOutput(lines, {json: Boolean(options.json)}, (l) => renderGlobal(l, options.limit))
    )
}

async function runEntities(
    owner: string | undefined,
    type: EntityTypeName | undefined,
    options: ListOptions
): Promise<void> {
    if (options.all) {
        await runAllEntities(type, options)
        return
    }
    const target = owner ?? getAccountName()
    if (options.capabilities) {
        const rows = (await getEntityInfos(target, type)).map(capabilityRow)
        console.log(
            formatOutput(rows, {json: Boolean(options.json)}, (r) => renderCapabilities(target, r))
        )
        return
    }
    if (options.full) {
        const json = Boolean(options.json)
        const rows = json
            ? await getEntitiesSnapshot(target, type)
            : await getEntityInfos(target, type)
        console.log(
            formatOutput(rows, {json}, () => renderFull(target, rows as ServerTypes.entity_info[]))
        )
        return
    }
    const snapshots = await getEntitiesSnapshot(target, type)
    const now = new Date()
    const rows = snapshots.map((s) => summarizeSnapshot(s, now))
    console.log(
        formatOutput(rows, {json: Boolean(options.json)}, (r) => renderSummaries(target, r, now))
    )
}

function registerFiltered(program: Command, name: string, type: EntityTypeName): void {
    program
        .command(name)
        .description(`List ${name} for an owner. Shorthand for \`entities --type ${type}\`.`)
        .argument('[owner]', 'account name')
        .option('--all', 'list across all players (ignores owner)')
        .option('--limit <n>', 'cap rows shown with --all (text only)', parseUint32)
        .option('--full', 'show full entity state instead of summaries')
        .option('--capabilities', CAPABILITIES_HELP)
        .option('--json', 'emit JSON instead of formatted text')
        .action(async (owner: string | undefined, options: ListOptions) => {
            await runEntities(owner, type, options)
        })
}

export function register(program: Command): void {
    program
        .command('entities')
        .description('List entities for an owner (defaults to self)')
        .argument('[owner]', 'account name')
        .option(
            '--type <t>',
            `filter by entity type (${ALL_ENTITY_TYPES.join('/')})`,
            parseEntityType
        )
        .option('--all', 'list across all players (ignores owner)')
        .option('--limit <n>', 'cap rows shown with --all (text only)', parseUint32)
        .option('--full', 'show full entity state instead of summaries')
        .option('--capabilities', CAPABILITIES_HELP)
        .option('--json', 'emit JSON instead of formatted text')
        .action(
            async (owner: string | undefined, options: ListOptions & {type?: EntityTypeName}) => {
                await runEntities(owner, options.type, options)
            }
        )

    for (const type of ALL_ENTITY_TYPES) {
        registerFiltered(program, PLURAL[type], type)
    }
}

const PLURAL: Record<EntityTypeName, string> = {
    ship: 'ships',
    container: 'containers',
    warehouse: 'warehouses',
    extractor: 'extractors',
    factory: 'factories',
    mdriver: 'massdrivers',
    mcatcher: 'masscatchers',
    nexus: 'nexuses',
    plot: 'plots',
    hub: 'hubs',
    workshop: 'workshops',
    builddock: 'builddocks',
    depot: 'depots',
    asmblyard: 'assemblyyards',
}
