// The weekly digest, "Galactic Racing Recap": one Components V2 card in ANNOUNCE_CHANNEL_ID (#autopilot; TEST_CHANNEL_ID
// while testing) every Monday, on the week before (Monday 00:00 UTC to Monday 00:00 UTC, by run date), in sections headed
// by a count (with the newRecord emoji when no earlier week reached it: exports.history): world records that fell and new
// record holders; runs and personal bests (top submitters, most popular boards, new Gold Standards); unique racers
// (points climbers, bops, rivalries, new champions and sweeps); credits earned; bounties; new racers. The new digest is pinned and the previous one unpinned (needs Pin Messages / Manage Messages;
// without it the post still goes out).
// In the database: digest/last { week (the week's Monday, ms), message, channel }, so a restart never posts twice
// (digest-testing/ for a testing copy).
const { ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SectionBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js')
const { testing } = require('../config.js')
const { database } = require('./firebase.js')
const { announce_channel, test_channel } = require('./data/discord/channel.js')
const records = require('./records.js')
const credits = require('./credits.js')
const data = require('./swgr/data.js')
const emoji = require('./data/discord/emoji.js')
const roles = require('./roles.js')
const weekly = require('./weekly.js')

const DAY = 24 * 60 * 60 * 1000, WEEK = 7 * DAY
const POST_HOUR = 14  // UTC, Monday: morning in the Americas, afternoon in Europe
exports.CHECK_EVERY = 15 * 60 * 1000
const PATH = testing ? 'digest-testing' : 'digest'
const fmt = records.formatTime
const time = s => `**\`${fmt(s)}\`**`
const cr = n => `${emoji.named('credits')} **${Math.round(n).toLocaleString('en-US')}**`
const place = rank => rank <= 10 ? emoji.named(`place_${rank}`) : `**#${rank}**`
const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n == 1 ? '' : 's'}`
const day = ms => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const EARNED = ['run', 'board filled', 'bounty won', 'rated a board', 'board of the week', 'territory']

// The Monday 00:00 UTC that starts the week holding `at`
exports.weekOf = at => {
    const d = new Date(at)
    const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * DAY
    return monday
}

// What card() gives up, in order, when a busy week runs past Discord's 4000 characters: planet emojis before board
// names, then records listed (8 -> 5), then their proof links
let planets = true, shown = 8, links = true
const boardName = (kind, target) => {
    const name = credits.boardName(kind, target)
    const planet = kind == 'arcade' ? data.event(target)?.planet : kind == 'scenario' ? data.scenario(target)?.planet : null
    const suffix = { scenario: ' (scenario)', tour: ' (final)', mprace: ' (multiplayer)', fullgame: ' (full game)' }[kind] ?? ''
    return `${planets && planet && emoji.planet[planet] ? `${emoji.planet[planet]} ` : ''}**${name}**${suffix}`
}

// Each week's headline counts, every week from the first run on: { <week start>: { runs, racers, pbs, records,
// newcomers, credits (earned, by when they were paid) } }, by run date, counted as summarize() does. The card marks a count that beats every earlier week's.
exports.history = () => {
    const weeks = {}, best = {}, mine = {}, seen = new Set(), recordAt = {}
    const week = w => weeks[w] ??= { runs: 0, racers: new Set(), pbs: 0, records: 0, newcomers: 0, credits: 0 }
    for (const t of records.allTimes().sort((a, b) => a.date - b.date)) {
        const w = week(exports.weekOf(t.date)), board = `${t.kind}:${t.target}`, key = `${board}:${t.user}`
        w.runs++
        w.racers.add(t.user)
        if (!seen.has(t.user)) { seen.add(t.user); w.newcomers++ }
        if (mine[key] != null && t.time < mine[key]) w.pbs++
        if (mine[key] == null || t.time < mine[key]) mine[key] = t.time
        // A board's record at the week's start and end (records: boards whose #1 got faster that week)
        const wk = `${board}:${exports.weekOf(t.date)}`
        recordAt[wk] ??= { week: w, start: best[board] ?? null }
        if (best[board] == null || t.time < best[board]) best[board] = t.time
        recordAt[wk].end = best[board]
    }
    for (const r of Object.values(recordAt)) if (r.start != null && r.end < r.start) r.week.records++
    for (const w of Object.values(weeks)) w.racers = w.racers.size
    for (const e of credits.allEntries()) if (e.amount > 0 && EARNED.includes(e.reason)) {
        const w = weeks[exports.weekOf(e.date)]
        if (w) w.credits += e.amount
    }
    return weeks
}
const HEADLINES = ['records', 'runs', 'pbs', 'racers', 'newcomers', 'credits']
// The highest of each headline count before the week starting at `start` (null: no earlier week)
exports.bestsBefore = (start, weeks = exports.history()) => {
    const earlier = Object.entries(weeks).filter(([w]) => Number(w) < start).map(([, c]) => c)
    return earlier.length ? Object.fromEntries(HEADLINES.map(k => [k, Math.max(...earlier.map(c => c[k]))])) : null
}

// Everything the card says about the week starting at `start`
exports.summarize = start => {
    const end = start + WEEK
    const all = records.allTimes()
    const week = all.filter(t => t.date >= start && t.date < end)
    const boards = [...new Set(week.map(t => `${t.kind}:${t.target}`))].map(k => k.split(':'))

    // Records: boards whose #1 at the end of the week is faster than at its start (a board's first time isn't one)
    const wrs = []
    // Personal bests (a run faster than every earlier one of theirs on the board), bops (racers who were ahead at the
    // start of the week, or anyone already there for a newcomer, and are behind at its end) and passes (run by run: who
    // each run went past, for the rivalries)
    const pbs = {}, bops = {}, passes = {}
    for (const [kind, target] of boards) {
        const before = records.leaderboard(kind, target, { before: start }), after = records.leaderboard(kind, target, { before: end })
        if (before[0] && after[0].time < before[0].time) wrs.push({ kind, target, user: after[0].user, time: after[0].time, was: before[0], proof: after[0].proof })
        const was = Object.fromEntries(before.map(t => [t.user, t.time])), now = Object.fromEntries(after.map(t => [t.user, t.time]))
        for (const u of Object.keys(now)) {
            if (was[u] != null && now[u] >= was[u]) continue
            const passed = before.filter(t => t.user != u && (was[u] == null || t.time < was[u]) && now[t.user] > now[u]).length
            if (passed) bops[u] = (bops[u] ?? 0) + passed
        }
        const mine = {}
        for (const t of all.filter(t => t.kind == kind && t.target == target && t.date < end).sort((a, b) => a.date - b.date)) {
            const prev = mine[t.user]
            if (t.date >= start && (prev == null || t.time < prev)) {
                if (prev != null) pbs[t.user] = (pbs[t.user] ?? 0) + 1
                for (const [v, time] of Object.entries(mine)) if (v != t.user && (prev == null || time < prev) && time > t.time) {
                    const pair = passes[[t.user, v].sort().join(' ')] ??= {}
                    pair[t.user] = (pair[t.user] ?? 0) + 1
                }
            }
            if (prev == null || t.time < prev) mine[t.user] = t.time
        }
    }
    wrs.sort((a, b) => (a.was.time - a.time) / a.was.time < (b.was.time - b.time) / b.was.time ? 1 : -1)

    // Rivalries: pairs who passed each other both ways this week, or a declared rival passed; most passes first
    const rivalries = Object.entries(passes).map(([pair, n]) => {
        const [a, b] = pair.split(' ').sort((x, y) => (n[y] ?? 0) - (n[x] ?? 0))
        return { a, b, ab: n[a] ?? 0, ba: n[b] ?? 0, declared: records.rivalOf(a) == b || records.rivalOf(b) == a }
    }).filter(r => r.ba || r.declared).sort((x, y) => (y.ab + y.ba) - (x.ab + x.ba) || y.ba - x.ba)

    // Climbers in the points standings over the main 50
    const main = data.boardSet('main').items.map(e => e.id)
    const pointsBefore = Object.fromEntries(records.points('arcade', main, { before: start }).map(s => [s.user, s]))
    const climbers = records.points('arcade', main, { before: end })
        .map(s => ({ ...s, gained: s.points - (pointsBefore[s.user]?.points ?? 0), was: pointsBefore[s.user]?.rank ?? null }))
        .filter(s => s.gained > 0).sort((a, b) => b.gained - a.gained || a.rank - b.rank)

    // Achievement roles as the times stood at the week's start and end: new champions, Gold Standards, record holders
    // and sweeps
    const rolesThen = roles.holdersAt(start), rolesNow = roles.holdersAt(end)
    const gained = key => [...rolesNow[key]].filter(u => !rolesThen[key].has(u))
    const champions = roles.ROLES.filter(r => r.single && rolesNow[r.key].size && gained(r.key).length)
        .map(r => ({ role: r, users: [...rolesNow[r.key]], from: [...rolesThen[r.key]].filter(u => !rolesNow[r.key].has(u)) }))
    const sweptThen = new Set(roles.sweepingAt(start).map(s => `${s.user}:${s.set}`))
    const sweeps = roles.sweepingAt(end).filter(s => !sweptThen.has(`${s.user}:${s.set}`))

    // New racers: their first time ever is this week
    const first = {}
    for (const t of all) if (first[t.user] == null || t.date < first[t.user]) first[t.user] = t.date
    const newcomers = Object.entries(first).filter(([, d]) => d >= start && d < end).sort((a, b) => a[1] - b[1]).map(([u]) => u)

    // Top submitters by runs; most popular boards by racers, then runs
    const runs = {}, racersOn = {}, submitted = {}
    for (const t of week) {
        const k = `${t.kind}:${t.target}`
        runs[k] = (runs[k] ?? 0) + 1
        ;(racersOn[k] ??= new Set()).add(t.user)
        submitted[t.user] = (submitted[t.user] ?? 0) + 1
    }
    const popular = Object.keys(runs).sort((a, b) => racersOn[b].size - racersOn[a].size || runs[b] - runs[a]).slice(0, 3)
        .map(k => ({ kind: k.split(':')[0], target: k.split(':')[1], racers: racersOn[k].size, runs: runs[k] }))

    // Bounties and credits (by when they happened, not run date)
    const bounties = credits.allBounties()
    const won = bounties.filter(b => b.status == 'won' && b.wonAt >= start && b.wonAt < end)
    const posted = bounties.filter(b => b.postedAt >= start && b.postedAt < end).sort((a, b) => b.pot - a.pot)
    const earned = {}, backers = {}
    for (const e of credits.allEntries()) {
        if (e.date < start || e.date >= end || e.amount <= 0 || !EARNED.includes(e.reason)) continue
        earned[e.user] = (earned[e.user] ?? 0) + e.amount
        if (e.backer) backers[e.backer] = (backers[e.backer] ?? 0) + e.amount
    }
    const sorted = o => Object.entries(o).sort((a, b) => b[1] - a[1])

    return {
        start, end, runs: week.length, racers: new Set(week.map(t => t.user)).size, newcomers,
        wrs, climbers, pbs: sorted(pbs), pbCount: Object.values(pbs).reduce((n, c) => n + c, 0), bops: sorted(bops), rivalries,
        submitters: sorted(submitted), popular, won, posted: posted.filter(b => b.postedBy != credits.HOUSE), champions, sweeps,
        golds: gained('gold'), recordHolders: gained('record'),
        earned: Object.values(earned).reduce((n, c) => n + c, 0), earners: sorted(earned), backers: sorted(backers),
        bests: exports.bestsBefore(start),
    }
}

const list = (items, n, line) => [...items.slice(0, n).map(line), items.length > n ? `-# and ${items.length - n} more` : null].filter(Boolean).join('\n')
// Names without speedrun.com profile links (each link is ~45 characters of the 4000)
const nameFor = user => records.nameFor(user).replace(/\[([^\]]*)\]\(<[^>]*>\)/g, '$1')
const who = user => user == credits.HOUSE ? 'the house' : nameFor(user)
const names = users => users.map(who).join(', ')
const top = (items, line) => items.slice(0, 3).map(line).join(', ')

// The Board of the Week starting at `start` (src/weekly.js; the live bot's pick, else what it would pick), the house's
// bounties posted with it, and the prizes paid for the week before
exports.boardOfWeek = async start => {
    const path = weekly.PATH.replace('-testing', '')  // the live bot's, also when previewing
    const recent = Object.entries((await database?.ref(path).orderByKey().endAt(String(start)).limitToLast(11).get())?.val() ?? {})
    const now = recent.find(([k]) => Number(k) == start)?.[1], last = recent.find(([k]) => Number(k) == start - WEEK)?.[1]
    const event = now?.event ?? weekly.pick(start, recent.filter(([k]) => Number(k) < start).map(([, w]) => w.event))?.event.id
    return event && {
        event, bounties: Object.keys(now?.bounties ?? {}).map(credits.bounty).filter(Boolean),
        last: last && { event: last.event, paid: Object.entries(last.paid ?? {}).sort((a, b) => b[1] - a[1]) },
    }
}

// The card for a week (summarize()'s result, with boardOfWeek()'s as s.board); null when nothing was raced. roleIds:
// achievement role name -> id in the guild it's posted to, so the roles show as mentions there (no pings)
exports.card = (s, roleIds = {}) => {
    if (!s.runs) return null
    s = { ...s, roleIds }
    const length = p => JSON.stringify(p.components[0].toJSON()).match(/"content":"(?:[^"\\]|\\.)*"/g)?.reduce((n, c) => n + JSON.parse(c.slice(10)).length, 0) ?? 0
    const steps = [() => {}, () => { planets = false }, () => { shown = 5 }, () => { links = false }]
    let payload
    for (const step of steps) {
        step()
        payload = draw(s)
        if (length(payload) <= 4000) break
    }
    planets = true; shown = 8; links = true
    return payload
}
const draw = s => {
    const container = new ContainerBuilder().setAccentColor(0xE3B341)
    const add = content => content && container.addTextDisplayComponents(new TextDisplayBuilder().setContent(content))
    // Text with a button beside it (a Components V2 section), or plain text without one
    const block = (content, button) => button
        ? container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(content)).setButtonAccessory(button))
        : add(content)
    const section = (title, lines, button) => {
        container.addSeparatorComponents(new SeparatorBuilder())
        block([`### ${title}`, ...lines.filter(Boolean)].join('\n'), button)
    }
    const view = (id, label) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(ButtonStyle.Secondary)
    // A headline count, with the new-record mark when no earlier week reached it
    const count = (n, key, word) => `${n.toLocaleString('en-US')}${s.bests && n > s.bests[key] ? ` ${emoji.newRecord}` : ''} ${word}${n == 1 ? '' : 's'}`
    const mainCount = data.boardSet('main').items.length
    const role = name => s.roleIds[name] ? `<@&${s.roleIds[name]}>` : `**${name}**`

    add([`-# ${day(s.start)} – ${day(s.end - DAY)}`, '# Galactic Racing Recap'].join('\n'))

    if (s.wrs.length) section(count(s.wrs.length, 'records', 'New World Record'), [
        list(s.wrs, shown, w =>
            `${w.proof && links ? `[${time(w.time)}](<${w.proof}>)` : time(w.time)} ${nameFor(w.user)} on ${boardName(w.kind, w.target)}` +
            ` (was ${fmt(w.was.time)}${w.was.user != w.user ? ` by ${nameFor(w.was.user)}` : ''})`),
        s.recordHolders.length && `${emoji.named('place_1')} New ${role('World Record Holder')}: ${names(s.recordHolders)}`,
    ])

    section([count(s.runs, 'runs', 'New Run'), s.pbCount && count(s.pbCount, 'pbs', 'Personal Best')].filter(Boolean).join(', '), [
        `${emoji.named('stopwatch')} **Top submitters**: ` + top(s.submitters, ([u, n]) => `${nameFor(u)} ${n}`),
        s.popular.length && `${emoji.named('tick')} **Most popular boards**: ` + s.popular.map(b => `${boardName(b.kind, b.target)} ${plural(b.racers, 'racer')}`).join(', '),
        s.pbs.length && `${emoji.named('chevron_up')} **Personal bests**: ` + top(s.pbs, ([u, n]) => `${nameFor(u)} ${n}`),
        s.golds.length && `${emoji.medal.gold} New ${role('Gold Standard')}, gold on all ${mainCount} events: ${names(s.golds)}`,
    ])

    section(count(s.racers, 'racers', 'Unique Racer'), [
        s.climbers.length && `${emoji.named('crown')} **Climbers** (points, all ${mainCount} events): ` +
            top(s.climbers, c => `${nameFor(c.user)} +${c.gained}${c.was && c.was != c.rank ? ` (${c.was} → ${c.rank})` : !c.was ? ` (new, ${c.rank})` : ''}`),
        s.bops.length && `${emoji.named('chevron_down')} **Bops**: ` + top(s.bops, ([u, n]) => `${nameFor(u)} ${n}`),
        s.rivalries.length && `${emoji.named('rival')} **Top rivalries**: ` +
            top(s.rivalries, r => `${nameFor(r.a)} **${r.ab}**–**${r.ba}** ${nameFor(r.b)}`),
        ...s.champions.map(c => `${emoji.named('crown')} **${names(c.users)}** ${c.users.length == 1 ? 'is' : 'are'} the new ${role(c.role.name)}${c.from.length ? `, taking it from ${names(c.from)}` : ''}`),
        ...s.sweeps.map(w => `${emoji.named('place_1')} **${nameFor(w.user)}** swept every board: ${role(w.role.name)}!`),
    ], view('arcade_category_overview', 'Standings'))

    // The house's cold-case bounties (posted with the Board of the Week, on other boards)
    const cold = (s.board?.bounties ?? []).filter(b => b.target != s.board.event)
    if (s.earned || cold.length) section(`${emoji.named('credits')} ${count(s.earned, 'credits', 'Earned').replace(/s$/, '')}`, [
        s.earners.length && `**Top earners**: ` + top(s.earners, ([u, n]) => `${nameFor(u)} ${cr(n)}`),
        ...s.won.map(b => `${emoji.named('bounty')} ${nameFor(b.winner)} claimed ${cr(b.pot)} on ${boardName(b.kind, b.target)} with ${time(b.time)}`),
        s.posted.length && `${emoji.named('bounty')} **Bounties posted**: ` + top(s.posted, b => `${nameFor(b.postedBy)} ${cr(b.pot)} on ${boardName(b.kind, b.target)}`) + (s.posted.length > 3 ? ` and ${s.posted.length - 3} more` : ''),
        s.backers.length && '-# ' + s.backers.map(([b, n]) => `${emoji.named(credits.BACKERS[b].emoji)} ${credits.BACKERS[b].name} ${cr(n)}`).join(' / '),
    ])
    for (const b of cold) block(`${emoji.named('bounty')} ${cr(b.pot)} on ${boardName(b.kind, b.target)} under ${time(b.under)}\n-# ${b.why[0].toUpperCase()}${b.why.slice(1)}`, view(`arcade_event_${b.target}`, 'View board'))

    const botw = s.board && data.event(s.board.event)
    if (botw) {
        const board = records.leaderboard('arcade', botw.id), age = board[0] && Math.floor((s.end - board[0].date) / DAY)
        const label = b => b.target == botw.id ? (b.excluded ? `under ${time(b.under)} (5th place; not for the top 4)` : `under ${time(b.under)} (the record)`)
            : ''
        const lastEvent = s.board.last && data.event(s.board.last.event)
        section(`Board of the Week: ${boardName('arcade', botw.id)}`, [
            board[0] && `-# Record ${time(board[0].time)} by ${nameFor(board[0].user)}, set ${plural(age, 'day')} ago / ${plural(board.length, 'racer')}`,
            `The week's top 3 (with proof) win ${cr(weekly.PRIZES[0])} / ${weekly.PRIZES.slice(1).map(p => `**${p.toLocaleString('en-US')}**`).join(' / ')} on Sunday night.`,
            ...s.board.bounties.filter(b => b.target == botw.id).map(b => `${emoji.named('bounty')} ${cr(b.pot)} ${label(b)}`),
            lastEvent && s.board.last.paid.length && `-# Last week's, ${lastEvent.name}: ` + s.board.last.paid.map(([u, n]) => `${nameFor(u)} ${cr(n)}`).join(', '),
        ], view(`arcade_event_${botw.id}`, 'View board'))
    }

    if (s.newcomers.length) section(count(s.newcomers.length, 'newcomers', 'New Racer'), [`Please welcome to the boards ${names(s.newcomers)}!`])

    return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }
}

// The digest's message for the week starting at `start`, for posting in `guild` (its achievement roles as mentions)
exports.build = async (start, guild) => {
    const s = { ...exports.summarize(start), board: await exports.boardOfWeek(start + WEEK) }
    const names = new Set(roles.ROLES.map(r => r.name))
    return exports.card(s, Object.fromEntries([...(guild?.roles.cache.values() ?? [])].filter(r => names.has(r.name)).map(r => [r.name, r.id])))
}

// Posts the digest for the week starting at `start` to `channelId`; returns the message or null
exports.post = async (client, start, channelId) => {
    const channel = channelId && await client.channels.fetch(channelId).catch(() => null)
    const payload = channel && await exports.build(start, channel.guild)
    return payload ? channel.send(payload) : null
}

// Once a week (Monday from POST_HOUR UTC): last week's digest, pinned in place of the one before
exports.check = async client => {
    if (!database || !records.loaded()) return
    const now = Date.now(), thisWeek = exports.weekOf(now)
    // Monday from POST_HOUR, or Tuesday if the bot was down; never a stale digest later in the week
    if (now < thisWeek + POST_HOUR * 60 * 60 * 1000 || now >= thisWeek + 2 * DAY) return
    const last = (await database.ref(`${PATH}/last`).get()).val()
    if (last?.week >= thisWeek - WEEK) return
    // Claim the week first, so two checks can't both post
    await database.ref(`${PATH}/last`).update({ week: thisWeek - WEEK })
    const message = await exports.post(client, thisWeek - WEEK, testing ? test_channel : announce_channel)
    if (!message) return
    await database.ref(`${PATH}/last`).update({ message: message.id, channel: message.channel.id })
    await message.pin().catch(error => console.error('[digest] pin', error.message))
    if (last?.message) {
        const old = await client.channels.fetch(last.channel).then(c => c.messages.fetch(last.message)).catch(() => null)
        await old?.unpin().catch(error => console.error('[digest] unpin', error.message))
    }
    return message
}
