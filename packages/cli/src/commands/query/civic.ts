import {
    charterName,
    getLocationType,
    getLocationTypeName,
    LocationType,
    civicBuildingLabel,
    type CharterProgress,
    type InfluenceStanding,
    type WorldBuilding,
} from '@shipload/sdk'
import {Command} from 'commander'
import {getGameSeed, getShipload} from '../../lib/client'
import {loadConfiguredActor} from '../../lib/config'
import type {CoordSubcommand} from '../../lib/coord-scope'
import {jsonStringify} from '../../lib/format'

function percent(part: bigint, total: bigint): number {
    return total === 0n ? 0 : Number((part * 10000n) / total) / 100
}

export function civicView(
    founded: boolean,
    charter: CharterProgress,
    buildings: WorldBuilding[],
    standing: InfluenceStanding | undefined,
    locationType: LocationType = LocationType.PLANET
) {
    return {
        founded,
        locationType: getLocationTypeName(locationType),
        foundingRequirement:
            locationType === LocationType.PLANET ? null : 'Founding needs a planet.',
        epoch: charter.epoch,
        buildings: buildings.map((b) => civicBuildingLabel(b.building)),
        queue: charter.queue.map((seat, index) => ({
            name: charterName(seat.nodeId),
            ...(index === 0
                ? {
                      progress: Math.min(100, percent(seat.progress, seat.cost)),
                      state: charter.settling
                          ? 'settling'
                          : charter.buildable
                            ? 'ready'
                            : 'funding',
                  }
                : {}),
        })),
        share: standing ? percent(standing.citizenshipActive, standing.locationActive) : null,
    }
}

export const SUBCOMMAND: CoordSubcommand = {
    name: 'civic',
    description: 'Show civic buildings, charter progress and your standing share',
    build: (ctx) =>
        new Command('civic')
            .description('Show civic buildings, charter progress and your standing share')
            .option('--json', 'emit JSON')
            .action(async (opts: {json?: boolean}) => {
                const sl = await getShipload()
                const location = {x: ctx.x, y: ctx.y}
                const actor = loadConfiguredActor()
                const [founded, charter, buildings, standing, seed] = await Promise.all([
                    sl.influence.isFounded(location),
                    sl.influence.getCharter(location),
                    sl.influence.getBuildings(location),
                    actor ? sl.influence.getStanding(actor, location) : Promise.resolve(undefined),
                    getGameSeed(),
                ])
                const view = civicView(
                    founded,
                    charter,
                    buildings,
                    standing,
                    getLocationType(seed, location)
                )
                if (opts.json) {
                    console.log(jsonStringify(view))
                    return
                }
                const lines = [
                    `Location (${ctx.x}, ${ctx.y}): ${view.founded ? 'founded' : 'unfounded'}`,
                    `Type: ${view.locationType}`,
                    ...(view.foundingRequirement ? [view.foundingRequirement] : []),
                    `Epoch: ${view.epoch}`,
                    `Buildings: ${view.buildings.join(', ') || 'none'}`,
                    'Charter queue:',
                ]
                if (!view.queue.length) lines.push('  none')
                for (const seat of view.queue)
                    lines.push(
                        `  ${seat.name}${seat.state ? `: ${seat.progress}% (${seat.state})` : ''}`
                    )
                lines.push(
                    `Your standing share: ${view.share === null ? 'unavailable (no signed-in player)' : `${view.share}%`}`
                )
                console.log(lines.join('\n'))
            }),
}
