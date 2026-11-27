const JUNGLE4 = '73e4385a2708e6d7048834fbc1079f2fabb17b3c125b146af438971e90716c4d'

const ORIGINS: Record<string, string> = {
    [JUNGLE4]: 'https://dev.shiploadgame.com',
}

const GAME_ORIGINS: Record<string, string> = {
    [`${JUNGLE4}:box.shipload`]: 'https://sandbox.shiploadgame.com',
}

export interface WebappTarget {
    gameContract?: string
    override?: string
}

export function webappOrigin(chainId: string, target: WebappTarget = {}): string | null {
    const id = chainId.toLowerCase()
    const origin =
        target.override ?? GAME_ORIGINS[`${id}:${target.gameContract ?? ''}`] ?? ORIGINS[id]
    return origin ? origin.replace(/\/+$/, '') : null
}

export function webappSignUrl(
    chainId: string,
    payload: string,
    target: WebappTarget = {}
): string | null {
    const origin = webappOrigin(chainId, target)
    return origin ? `${origin}/sign/${payload}` : null
}
