import qqLeaderboard from '@/modules/utils/musicSdk/tx/leaderboard.js'
import kugouLeaderboard from '@/modules/utils/musicSdk/kg/leaderboard.js'
import { signatureParams } from '@/modules/utils/musicSdk/kg/util.js'

export type RecommendationSource = 'netease' | 'qq' | 'kugou'
export type JsonGetter = (url: string, init?: RequestInit) => Promise<any>
type FavoriteCount = { count: number; lowerBound?: boolean }
export type FavoriteSong = {
    music: any; favoriteCount: number; favoriteUpdatedAtMs: number; favoriteCountIsLowerBound?: boolean
}

type Provider = 'qq' | 'kugou'
type Chart = {
    id: number; name: string; updatedAtMs: number
    total: number; candidates: { countId: string; music: any }[]
}

const LIMIT = 45
const BATCH_SIZE = 30
const QQ_ORIGIN = 'https://u.y.qq.com'
const KUGOU_GATEWAY = 'https://gateway.kugou.com'

function qqRequest(key: string, module: string, method: string, param: object): string {
    const url = new URL('/cgi-bin/musicu.fcg', QQ_ORIGIN)
    url.search = new URLSearchParams({
        format: 'json',
        data: JSON.stringify({
            comm: { uin: 0, format: 'json', ct: 20, cv: 1859 },
            [key]: { module, method, param },
        }),
    }).toString()
    return url.toString()
}

function chartTime(value: unknown): number {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/.test(value)) return 0
    const time = Date.parse(`${value.includes(' ') ? value.replace(' ', 'T') : value + 'T00:00:00'}+08:00`)
    return Number.isFinite(time) ? time : 0
}

async function getQqChart(getJson: JsonGetter, id: number, name: string): Promise<Chart> {
    const result = await getJson(qqRequest('toplist', 'musicToplist.ToplistInfoServer', 'GetDetail', {
        topid: id, num: LIMIT,
    }))
    const chart = result?.toplist?.data
    if (result?.code !== 0 || result.toplist?.code !== 0 || !Array.isArray(chart?.songInfoList)) {
        throw new Error('QQ Music chart unavailable')
    }
    const candidates = []
    for (const row of chart.songInfoList.slice(0, LIMIT)) {
        if (typeof row?.mid !== 'string' || !/^[a-z0-9]{10,20}$/i.test(row.mid) ||
            typeof row.title !== 'string' || !row.file || !row.album) continue
        const [music] = qqLeaderboard.filterData([row])
        candidates.push({ countId: row.mid, music: { ...music, id: `tx_${row.mid}` } })
    }
    return {
        id, name, candidates, total: chart.data?.totalNum ?? candidates.length,
        updatedAtMs: chartTime(chart.data?.updateTime),
    }
}

async function getKugouChart(getJson: JsonGetter, id: number, name: string): Promise<Chart> {
    const url = new URL(`/rank/info/${id}`, 'https://m.kugou.com')
    url.search = new URLSearchParams({ json: 'true', pagesize: String(LIMIT) }).toString()
    const result = await getJson(url.toString())
    if (!Array.isArray(result?.songs?.list)) throw new Error('Kugou chart unavailable')
    const candidates = []
    for (const row of result.songs.list.slice(0, LIMIT)) {
        if (!Number.isSafeInteger(row?.album_audio_id) || row.album_audio_id <= 0 ||
            !(typeof row?.audio_id === 'number' && Number.isSafeInteger(row.audio_id) && row.audio_id > 0) ||
            typeof row.songname !== 'string' || typeof row.hash !== 'string' || !row.hash) continue
        const [music] = kugouLeaderboard.filterData([row])
        candidates.push({ countId: String(row.album_audio_id), music: { ...music, id: `kg_${music.songmid}` } })
    }
    return {
        id, name, candidates, total: result.songs.total ?? candidates.length,
        updatedAtMs: chartTime(result.info?.rank_id_publish_date),
    }
}

function exactCount(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

async function qqCounts(getJson: JsonGetter, ids: string[]): Promise<Map<string, FavoriteCount>> {
    const reply = await getJson(qqRequest('result', 'music.musicasset.SongFavRead', 'GetSongFansNumberByMid', {
        v_songMid: ids,
    }))
    const data = reply?.result?.data
    if (reply?.code !== 0 || reply.result?.code !== 0 || !data) throw new Error('QQ Music counts unavailable')
    const counts = new Map<string, FavoriteCount>()
    for (const id of ids) {
        const exact = exactCount(data.m_numbers?.[id])
        const shown = data.m_show?.[id]
        // QQ can cap the numeric field and return the usable lower bound in m_show.
        const match = typeof shown === 'string' && /^(\d+(?:\.\d{1,4})?)\s*(?:w|万)\+$/i.exec(shown.trim())
        const lowerBound = match ? exactCount(Math.round(Number(match[1]) * 10_000)) : undefined
        if (lowerBound !== undefined && lowerBound >= (exact ?? 0)) {
            counts.set(id, { count: lowerBound, lowerBound: true })
        } else if (exact !== undefined && exact !== 1_000_001) {
            // The provider uses 1,000,001 as a capped value on some popular tracks.
            counts.set(id, { count: exact })
        }
    }
    return counts
}

async function kugouCounts(getJson: JsonGetter, ids: string[], now: () => number): Promise<Map<string, FavoriteCount>> {
    const url = new URL('/count/v1/audio/mget_collect', KUGOU_GATEWAY)
    const clienttime = String(Math.floor(now() / 1000))
    const params = new URLSearchParams({
        appid: '1005', clientver: '20489', clienttime, dfid: '-', mid: '0', uuid: '-',
        mixsongids: ids.join(','),
    })
    // Sign the wire values before URL-encoding the comma-separated IDs.
    params.set('signature', signatureParams([...params].map(([key, value]) => `${key}=${value}`).join('&')))
    url.search = params.toString()
    const reply = await getJson(url.toString(), { headers: { dfid: '-', mid: '0', clienttime } })
    if (reply?.errcode !== 0 || reply.status !== 1 || !Array.isArray(reply.data?.list)) {
        throw new Error('Kugou counts unavailable')
    }
    const counts = new Map<string, FavoriteCount>()
    for (const item of reply.data.list) {
        const count = exactCount(item?.count)
        if (count !== undefined) counts.set(String(item.mixsongid), { count })
    }
    return counts
}

export async function loadProviderFavorites(
    source: Provider, getJson: JsonGetter, now: () => number, minimum: number,
) {
    const pending = source === 'qq'
        ? [getQqChart(getJson, 26, '热歌榜'), getQqChart(getJson, 36, 'K歌金曲榜')]
        : [getKugouChart(getJson, 8888, 'TOP500'), getKugouChart(getJson, 49225, '80后热歌榜')]
    const results = await Promise.allSettled(pending)
    const charts = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
    const candidates = [...new Map(charts.flatMap(chart =>
        chart.candidates.map(candidate => [candidate.countId, candidate] as const))).values()]
    if (!candidates.length) throw new Error('No verifiable chart candidates')
    let partial = charts.length < pending.length
    let scannedCount = 0
    let verified = 0
    const song: FavoriteSong[] = []
    for (let offset = 0; offset < candidates.length; offset += BATCH_SIZE) {
        const batch = candidates.slice(offset, offset + BATCH_SIZE)
        const ids = batch.map(candidate => candidate.countId)
        scannedCount += ids.length
        try {
            const counts = await (source === 'qq' ? qqCounts(getJson, ids) : kugouCounts(getJson, ids, now))
            const favoriteUpdatedAtMs = now()
            for (const item of batch) {
                const result = counts.get(item.countId)
                if (result === undefined) { partial = true; continue }
                verified++
                if (result.count < minimum) continue
                song.push({
                    music: item.music, favoriteCount: result.count, favoriteUpdatedAtMs,
                    favoriteCountIsLowerBound: result.lowerBound,
                })
            }
        } catch {
            partial = true
            break
        }
    }
    if (!verified) throw new Error('No single-song counts verified')
    return {
        chartId: charts.map(chart => chart.id).join(','),
        chartName: charts.map(chart => chart.name).join(' · '),
        chartUpdatedAtMs: Math.max(...charts.map(chart => chart.updatedAtMs)) || null,
        chartSongCount: charts.reduce((sum, chart) => sum + chart.total, 0),
        candidateCount: candidates.length, scannedCount, partial, song,
    }
}
