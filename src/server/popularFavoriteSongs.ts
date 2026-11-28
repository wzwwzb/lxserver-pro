import musicDetail from '@/modules/utils/musicSdk/wy/musicDetail.js'
import { loadProviderFavorites, type FavoriteSong, type JsonGetter, type RecommendationSource } from './popularFavoriteProviders'

// Both endpoints are public and require neither a user's music-source credentials
// nor a NetEase account. The red-count endpoint returns people who hearted a song.
const ORIGIN = 'https://music.163.com'
const CHART_ID = '6723173524'
const CHART_NAME = '网络热歌榜'
const THRESHOLD = 1_000_000
const MAX_CANDIDATES = 40
const MAX_RESULTS = 30
const CACHE_MS = 6 * 60 * 60 * 1000
const PARTIAL_CACHE_MS = 10 * 60 * 1000
const MAX_STALE_MS = 24 * 60 * 60 * 1000
const FAILURE_BACKOFF_MS = 60 * 1000
const REQUEST_INTERVAL_MS = 350
const REFRESH_BUDGET_MS = 25_000
const REQUEST_TIMEOUT_MS = 4000
const DAILY_THRESHOLD = 10_000_000
const DAILY_CHART_SIZE = 45
const DAILY_REFRESH_BUDGET_MS = 65_000
const DAY_MS = 24 * 60 * 60 * 1000
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000

export type PopularFavoriteSnapshot = {
    source: RecommendationSource; chartId: string; chartName: string; chartUpdatedAtMs: number | null
    updatedAtMs: number; cacheTtlMs: number; stale: boolean; partial: boolean
    scannedCount: number; candidateCount: number; chartSongCount: number; song: FavoriteSong[]
    recommendationDay?: string; minimumFavoriteCount?: number
}

class UpstreamError extends Error {
    constructor(readonly rateLimited = false) { super('Popular songs upstream unavailable') }
}

async function fetchUpstreamJson(url: string, init?: RequestInit): Promise<any> {
    let response: Response
    try {
        const origin = new URL(url).origin
        response = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0', Referer: `${origin}/`, Origin: origin, ...init?.headers },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (!response.ok) throw new UpstreamError(response.status === 429 || response.status === 403)
        return await response.json()
    } catch (error) {
        if (error instanceof UpstreamError) throw error
        throw new UpstreamError()
    }
}

function shanghaiDay(time: number): number {
    return Math.floor((time + SHANGHAI_OFFSET_MS) / DAY_MS)
}

function dailyEdition(snapshot: PopularFavoriteSnapshot): PopularFavoriteSnapshot {
    const day = shanghaiDay(snapshot.updatedAtMs)
    const nextMidnight = (day + 1) * DAY_MS - SHANGHAI_OFFSET_MS
    const unique = new Map<string, FavoriteSong>()
    for (const item of snapshot.song) {
        const previous = unique.get(item.music.id)
        if (!previous || previous.favoriteCount < item.favoriteCount) unique.set(item.music.id, item)
    }
    const pool = [...unique.values()].sort((a, b) => a.music.id.localeCompare(b.music.id, 'en'))
    // Keep an unshown portion when possible, so consecutive dates have
    // different songs even when the upstream charts do not change.
    const size = Math.min(MAX_RESULTS, Math.ceil(pool.length / 2))
    const start = size ? (day * size) % pool.length : 0
    const song = Array.from({ length: size }, (_, index) => pool[(start + index) % pool.length])
    const remaining = nextMidnight - snapshot.updatedAtMs
    return {
        ...snapshot, song, minimumFavoriteCount: DAILY_THRESHOLD,
        recommendationDay: new Date(day * DAY_MS).toISOString().slice(0, 10),
        cacheTtlMs: snapshot.partial ? Math.min(remaining, PARTIAL_CACHE_MS) : remaining,
    }
}

/** Shared cache and single in-flight refresh limit load across users and devices. */
export class PopularFavoriteSongsService {
    private cache: PopularFavoriteSnapshot | null = null
    private inFlight: Promise<PopularFavoriteSnapshot> | null = null
    private retryAfterMs = 0

    constructor(
        private readonly getJson: JsonGetter = fetchUpstreamJson,
        private readonly now: () => number = Date.now,
        private readonly delay: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
        private readonly dailySource?: RecommendationSource,
    ) { }

    async get(): Promise<PopularFavoriteSnapshot> {
        const now = this.now()
        if (this.cache && now - this.cache.updatedAtMs < this.cache.cacheTtlMs) return this.cache
        if (this.inFlight) return this.inFlight
        if (now < this.retryAfterMs) {
            if (this.cache && now - this.cache.updatedAtMs < MAX_STALE_MS) return { ...this.cache, stale: true }
            throw new UpstreamError()
        }
        this.inFlight = this.refresh().then(snapshot => {
            this.cache = this.dailySource ? dailyEdition(snapshot) : snapshot
            this.retryAfterMs = 0
            return this.cache
        }).catch(error => {
            this.retryAfterMs = this.now() + FAILURE_BACKOFF_MS
            if (this.cache && this.now() - this.cache.updatedAtMs < MAX_STALE_MS) return { ...this.cache, stale: true }
            throw error
        }).finally(() => { this.inFlight = null })
        return this.inFlight
    }

    private async refresh(): Promise<PopularFavoriteSnapshot> {
        if (this.dailySource && this.dailySource !== 'netease') {
            const data = await loadProviderFavorites(this.dailySource, this.getJson, this.now, DAILY_THRESHOLD)
            return {
                ...data, source: this.dailySource, updatedAtMs: this.now(),
                cacheTtlMs: 0, stale: false,
            }
        }
        return this.refreshNetEase()
    }

    private async loadNetEaseChart(id: string, name: string, limit: number) {
        const url = new URL('/api/v6/playlist/detail', ORIGIN)
        url.search = new URLSearchParams({ id, n: String(limit), s: '0' }).toString()
        const result = await this.getJson(url.toString())
        const chart = result?.playlist
        if (result?.code !== 200 || !Array.isArray(chart?.trackIds)) throw new UpstreamError()
        const ids = Array.from(new Set<number>(chart.trackIds
            .map((item: any) => item?.id)
            .filter((id: any) => Number.isSafeInteger(id) && id > 0)))
        return { id, name, ids, updateTime: Number.isSafeInteger(chart.updateTime) && chart.updateTime > 0 ? chart.updateTime : 0 }
    }

    private async refreshNetEase(): Promise<PopularFavoriteSnapshot> {
        const startedAt = this.now()
        const perChart = this.dailySource ? DAILY_CHART_SIZE : MAX_CANDIDATES
        const pending = [this.loadNetEaseChart(CHART_ID, CHART_NAME, perChart)]
        if (this.dailySource) pending.push(this.loadNetEaseChart('3778678', '热歌榜', perChart))
        const reports = await Promise.allSettled(pending)
        const charts = reports.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
        const candidates = [...new Set(charts.flatMap(chart => chart.ids.slice(0, perChart)))]
        if (!candidates.length) throw new UpstreamError()
        const detailUrl = new URL('/api/v3/song/detail', ORIGIN)
        detailUrl.search = new URLSearchParams({
            c: JSON.stringify(candidates.map(id => ({ id }))), ids: JSON.stringify(candidates),
        }).toString()
        const details = await this.getJson(detailUrl.toString())
        if (details?.code !== 200 || !Array.isArray(details.songs) || !Array.isArray(details.privileges)) throw new UpstreamError()
        const songsById = new Map<number, any>(details.songs.map((song: any) => [song.id, song]))
        const privilegesById = new Map<number, any>(details.privileges.map((privilege: any) => [privilege.id, privilege]))

        const song: FavoriteSong[] = []
        let scannedCount = 0
        let successfulCount = 0
        let consecutiveFailures = 0
        let partial = charts.length < pending.length
        const budget = this.dailySource ? DAILY_REFRESH_BUDGET_MS : REFRESH_BUDGET_MS
        const minimum = this.dailySource ? DAILY_THRESHOLD : THRESHOLD
        for (const id of candidates) {
            if (!this.dailySource && song.length >= MAX_RESULTS) break
            if (this.now() - startedAt >= budget) { partial = true; break }
            const item = songsById.get(id)
            const privilege = privilegesById.get(id)
            if (!item || !privilege) { partial = true; continue }
            if (scannedCount) await this.delay(REQUEST_INTERVAL_MS)
            if (this.now() - startedAt >= budget) { partial = true; break }
            scannedCount++
            try {
                const countUrl = new URL('/api/song/red/count', ORIGIN)
                countUrl.search = new URLSearchParams({ songId: String(id) }).toString()
                const result = await this.getJson(countUrl.toString())
                const count = result?.data?.count
                if (result?.code !== 200 || !Number.isSafeInteger(count) || count < 0) throw new UpstreamError(result?.code === 429 || result?.code === 403)
                successfulCount++
                consecutiveFailures = 0
                if (count < minimum) continue
                const music = (musicDetail as any).filterList({ songs: [item], privileges: [privilege] })[0]
                if (!music) { partial = true; continue }
                music.id = `wy_${id}`
                song.push({ music, favoriteCount: count, favoriteUpdatedAtMs: this.now() })
            } catch (error) {
                partial = true
                consecutiveFailures++
                if ((error instanceof UpstreamError && error.rateLimited) || consecutiveFailures >= 3) break
            }
        }
        if (!successfulCount) throw new UpstreamError()
        return {
            source: 'netease',
            chartId: charts.map(chart => chart.id).join(','),
            chartName: charts.map(chart => chart.name).join(' · '),
            chartUpdatedAtMs: Math.max(...charts.map(chart => chart.updateTime)) || null,
            updatedAtMs: this.now(), cacheTtlMs: partial ? PARTIAL_CACHE_MS : CACHE_MS,
            stale: false, partial, scannedCount, candidateCount: candidates.length,
            chartSongCount: new Set(charts.flatMap(chart => chart.ids)).size, song,
        }
    }
}

export const popularFavoriteSongs = new PopularFavoriteSongsService()
export const dailyPopularFavoriteSongs: Record<RecommendationSource, PopularFavoriteSongsService> = {
    netease: new PopularFavoriteSongsService(undefined, undefined, undefined, 'netease'),
    qq: new PopularFavoriteSongsService(undefined, undefined, undefined, 'qq'),
    kugou: new PopularFavoriteSongsService(undefined, undefined, undefined, 'kugou'),
}
