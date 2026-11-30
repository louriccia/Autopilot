// Community times and feedback for arcade events and scenarios, kept in the database and always keyed by Discord id
// (like Botto), never by name:
//   times/<push id>                     { kind, target, user, submittedBy, time (s), platform, proof, notes, date,
//                                         youtube? (the proof video's channel id), src?, srcUser? (the speedrun.com
//                                         run and account it came from, src/speedrun.js) }: date is when the run happened, as
//                                         far as we know (the earlier of upload and post for replays; else when saved)
//   youtube/<channel id>                { user, name, linkedBy, linkedAt }: whose runs a YouTube channel's videos are
//   rivals/<discord id>                 { rival (discord id), setAt }: the racer they measure themselves against
//   gamertags/<discord id>/<key>        an in-game name of theirs, as a screenshot showed it: a tour results row picked
//                                       by its person icon (src/replays.js), so their next screenshot is matched by name
//   feedback/<kind>/<target>/<user>     { rating: up | neutral | down, date }
//   submitters/<discord id>             { addedBy, addedAt }: may submit times for other people
//   staff/<event id>/<name>              { seconds, from: developer | publisher }: staff times on arcade cards
//                                       (by name: staff aren't necessarily on the server; /times staff)
// kind is 'arcade' (target = event id), 'scenario' (target = scenario id), 'tour' (target = tour id: its final race,
// data/swgr/tours.json), 'mprace' (target = one of the races a tour's stops draw, data.tourRaces) or 'fullgame' (target = a speedrun.com full-game category, data/community/fullgame.json: a
// real-time run, with the campaign difficulty it was on as difficulty). A tour's times (its final, its races) can say
// who raced (character: a racer id, data.racers), whether it was a podium or an underdog run (run: podium | underdog)
// and, on a race with more than one layout, which (layout: mines | scorching; none is the standard one); a speeder tour's
// can say the vehicle class raced (vehicle: speeder-bike | landspeeder | skim-speeder, VEHICLES). Pages read the in-memory copies below,
// kept current by listeners that start with the bot (listen()), so building a card never waits on the database.
const { PermissionFlagsBits } = require('discord.js')
const { database } = require('./firebase.js')
const { submitter_roles } = require('./data/discord/guild.js')

let times = {}, feedback = {}, submitters = {}, staff = {}, youtube = {}, rivals = {}, gamertags = {}, profiles = {}
// Called after the times change in the database, from anywhere (saves, removals, imports; src/roles.js)
exports.onChange = []
let loaded = false
exports.loaded = () => loaded
exports.listen = () => {
    if (!database) return
    database.ref('times').on('value', s => {
        times = s.val() ?? {}
        loaded = true
        for (const fn of exports.onChange) fn()
    })
    database.ref('feedback').on('value', s => { feedback = s.val() ?? {} })
    database.ref('submitters').on('value', s => { submitters = s.val() ?? {} })
    database.ref('staff').on('value', s => { staff = s.val() ?? {} })
    database.ref('youtube').on('value', s => { youtube = s.val() ?? {} })
    database.ref('rivals').on('value', s => { rivals = s.val() ?? {} })
    database.ref('gamertags').on('value', s => { gamertags = s.val() ?? {} })
    database.ref('profiles').on('value', s => { profiles = s.val() ?? {} })
}

// "1:08.92", "68.92", "1:01:08.9" -> seconds to the hundredth (the game's precision); null if it isn't a time.
// Three parts without a decimal point are minutes:seconds:hundredths, the way people type the game's times:
// "1:10:00" -> 1:10.00 (no run takes an hour).
// Digits alone get the separators by length, from the right (hundredths, seconds, minutes, hours):
// "5555" -> 55.55, "10329" -> 1:03.29, "1010329" -> 1:01:03.29
// hours: a full-game run, where three parts are hours:minutes:seconds ("2:44:44").
exports.parseTime = (text, { hours = false } = {}) => {
    let s = String(text ?? '').trim()
    if (!hours) s = s.replace(/^(\d{1,2}):(\d{2}):(\d{2})$/, '$1:$2.$3')
    if (/^\d{3,8}$/.test(s)) {
        const hu = s.slice(-2), sec = s.slice(-4, -2), mi = s.slice(-6, -4), h = s.slice(0, -6)
        s = [h, mi, sec].filter(Boolean).join(':') + '.' + hu
    }
    const m = s.match(/^(?:(\d+):)?(?:(\d{1,2}):)?(\d{1,2}(?:\.\d+)?)$/)
    if (!m) return null
    const [h, mi] = m[2] != null ? [Number(m[1]), Number(m[2])] : [0, Number(m[1] ?? 0)]
    if ((m[1] != null && Number(m[3]) >= 60) || (m[2] != null && mi >= 60)) return null  // "1:75" isn't a time
    const seconds = h * 3600 + mi * 60 + Number(m[3])
    return seconds > 0 && seconds < 24 * 3600 ? Math.round(seconds * 100) / 100 : null
}

// Seconds -> the game's time format, to hundredths: 70.41 -> "1:10.41", 56.84 -> "56.84"; full-game runs and totals
// past an hour get hours: 9884.35 -> "2:44:44.35"
exports.formatTime = s => {
    const cs = Math.round(s * 100), h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, rest = (cs % 6000) / 100
    const sec = rest.toFixed(2).padStart(5, '0')
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : m ? `${m}:${sec}` : rest.toFixed(2)
}

// Each person's best time, fastest first. before: the board as it stood then (only runs dated earlier); run,
// character, vehicle: only podium or underdog runs, one character's, one vehicle class's (a tour's boards)
exports.RUNS = ['podium', 'underdog']
exports.VEHICLES = ['speeder-bike', 'landspeeder', 'skim-speeder']  // the classes a speeder tour is raced in (data.classes ids)
exports.leaderboard = (kind, target, { before, run, character, vehicle } = {}) => {
    const best = {}
    for (const [id, t] of Object.entries(times)) {
        if (t.kind != kind || t.target != target || (before && t.date >= before) || (run && t.run != run)) continue
        if ((character && t.character != character) || (vehicle && t.vehicle != vehicle)) continue
        if (!best[t.user] || t.time < best[t.user].time) best[t.user] = { id, ...t }
    }
    return Object.values(best).sort((a, b) => a.time - b.time || a.date - b.date)
}

// Totals across several boards (an arcade category): each person's best on every one of them, summed; only people
// with a time on all of them are ranked. Also returns how many of the boards each person has a time on.
exports.cumulative = (kind, targets, { before } = {}) => {
    const bests = targets.map(t => Object.fromEntries(exports.leaderboard(kind, t, { before }).map(x => [x.user, x.time])))
    const users = new Set(bests.flatMap(b => Object.keys(b)))
    const done = {}, ranked = []
    for (const u of users) {
        done[u] = bests.filter(b => b[u] != null).length
        if (done[u] == targets.length) ranked.push({ user: u, time: Math.round(bests.reduce((n, b) => n + b[u], 0) * 100) / 100 })
    }
    ranked.sort((a, b) => a.time - b.time).forEach((r, i) => { r.rank = i + 1 })
    return { ranked, done }
}

// Points across several boards, for everyone with a time on any of them: each board's top 5 score POINTS by place
// (1st most). Most points first; a tie goes to more 1sts, then more 2nds and so on, and people level on all of that
// share the place. Each entry: { user, points, places: [how many 1sts, 2nds, ... 5ths], rank }
exports.POINTS = [10, 7, 5, 3, 1]
exports.points = (kind, targets, { before } = {}) => {
    const scores = {}
    for (const target of targets) exports.leaderboard(kind, target, { before }).slice(0, exports.POINTS.length).forEach((t, i) => {
        const s = scores[t.user] ??= { user: t.user, points: 0, places: exports.POINTS.map(() => 0) }
        s.points += exports.POINTS[i]
        s.places[i]++
    })
    const key = s => [s.points, ...s.places]
    const compare = (a, b) => key(b).reduce((d, v, i) => d || v - key(a)[i], 0)
    const ranked = Object.values(scores).sort(compare)
    ranked.forEach((s, i) => { s.rank = i && !compare(ranked[i - 1], s) ? ranked[i - 1].rank : i + 1 })
    return ranked
}

exports.feedbackCounts =(kind, target) => {
    const counts = { up: 0, neutral: 0, down: 0 }
    for (const f of Object.values(feedback[kind]?.[target] ?? {})) counts[f.rating] = (counts[f.rating] ?? 0) + 1
    return counts
}
// How someone rated a board (up | neutral | down), or null
exports.ratingOf = (kind, target, user) => feedback[kind]?.[target]?.[user]?.rating ?? null

// The platform someone last submitted on, to prefill the next submission
// The platforms a time can be on: the form's and /submit's fixed choices
exports.PLATFORMS = ['PC', 'PS5', 'Xbox']

exports.lastPlatform = user => Object.values(times).filter(t => t.user == user && exports.PLATFORMS.includes(t.platform)).sort((a, b) => b.date - a.date)[0]?.platform ?? ''

// A member's platform from the server's console roles ("PC Player", "PlayStation Player", "XBOX Player"), matched by
// name so any server's roles work; only when they have exactly one
const ROLE_PLATFORMS = [['PC', /\bPC\b|Steam/i], ['PS5', /PlayStation|\bPS5?\b/i], ['Xbox', /Xbox/i]]
exports.rolePlatform = member => {
    const names = member?.roles?.cache?.map(r => r.name) ?? []
    const found = ROLE_PLATFORMS.filter(([, re]) => names.some(n => re.test(n)))
    return found.length == 1 ? found[0][0] : ''
}
// The platform a time defaults to: their last submission's, else their console role's
exports.defaultPlatform = (user, member) => exports.lastPlatform(user) || exports.rolePlatform(member)

// Server managers, anyone on the submitters list, and anyone with a submitter role (SUBMITTER_ROLE_IDS) may submit
// for others
exports.canSubmitForOthers = member => !!(member?.permissions?.has?.(PermissionFlagsBits.ManageGuild)
    || submitters[member?.id ?? member?.user?.id]
    || submitter_roles.some(id => member?.roles?.cache?.has(id)))

// Saves a time. If the same person already has that exact time on that board, it isn't saved twice: any new
// details (platform, proof, notes) given this time replace the old ones instead, and blank ones keep what was there.
// Returns { id, duplicate, updated: [the detail fields that changed] }.
const DETAILS = ['platform', 'proof', 'notes', 'character', 'run', 'layout', 'vehicle']
// Video proof beats a screenshot: a repeat brings a video in over a screenshot (or a post), never the other way. The
// date stays the earliest, so a screenshot posted first and its video later keep the screenshot's time.
exports.isVideo = url => /youtu\.?be|twitch\.tv|streamable\.com|medal\.tv|vimeo\.com|\.(mp4|mov|webm|mkv)(\?|$)/i.test(url ?? '')
const replaces = (f, next, old) => !(f == 'proof' && exports.isVideo(old) && !exports.isVideo(next))
// entry.date (when the run happened, if known) defaults to now; a repeat with an earlier date moves the saved one back,
// and one that knows the proof video's channel (entry.youtube) or its speedrun.com run (entry.src, entry.srcUser) fills
// it in. None of those counts as an updated detail.
exports.addTime = async entry => {
    entry = { ...entry, date: entry.date ?? Date.now() }
    for (const f of ['youtube', 'src', 'srcUser', 'srcName', 'difficulty', 'character', 'run', 'layout', 'vehicle']) if (!entry[f]) delete entry[f]
    const same = Object.entries(times).find(([, t]) => t.kind == entry.kind && t.target == entry.target && t.user == entry.user && t.time == entry.time)
    if (same) {
        const [id, old] = same
        const changes = Object.fromEntries(DETAILS.filter(f => entry[f] && entry[f] != old[f] && replaces(f, entry[f], old[f])).map(f => [f, entry[f]]))
        const quiet = { ...(entry.date < old.date ? { date: entry.date } : {}), ...Object.fromEntries(['youtube', 'src', 'srcUser', 'srcName', 'difficulty'].filter(f => entry[f] && !old[f]).map(f => [f, entry[f]])) }
        if (Object.keys(changes).length || Object.keys(quiet).length) {
            await database.ref(`times/${id}`).update({ ...changes, ...quiet })
            times[id] = { ...old, ...changes, ...quiet }
        }
        return { id, duplicate: true, updated: Object.keys(changes) }
    }
    const ref = await database.ref('times').push(entry)
    times[ref.key] = entry  // so the card that's redrawn next already shows it
    return { id: ref.key, duplicate: false }
}

// Racers are Discord ids, except runs from speedrun.com accounts nobody has linked yet (src/speedrun.js):
// 'src:<src user id>', or 'src:guest:<name>' for src's guest runners
exports.isDiscord = user => /^\d+$/.test(user ?? '')
// A racer as shown on boards and in messages: a mention, or an unlinked runner's src name (from their times' srcName)
// linked to their src profile
const plain = s => s.replace(/[_*~`|\\[\]<>]/g, '\\$&')  // src names often have underscores
exports.escape = plain
exports.who = user => {
    if (exports.isDiscord(user)) return `<@${user}>`
    if (user == 'house') return 'Autopilot'  // the house's bounties (src/credits.js postHouseBounty)
    const guest = String(user).match(/^src:guest:(.*)$/)?.[1]
    if (guest) return plain(guest)
    const name = Object.values(times).find(t => t.user == user && t.srcName)?.srcName
    return name ? `[${plain(name)}](<https://www.speedrun.com/users/${encodeURIComponent(name)}>)` : 'a speedrun.com runner'
}
// A Discord racer's name, unformatted: as the main server shows them now (memberName, set by bot.js from its member
// cache), else their profile (profiles/, src/profiles.js), else null
exports.memberName = () => null
exports.nameOf = user => exports.memberName(user) ?? profiles[user]?.name ?? null
// A racer by name, never a mention (Discord often can't resolve mentions of members it hasn't cached, and names read
// better in a list): a Discord racer's name, else records.who (src runners by their src name; a mention only when the
// name isn't known at all)
exports.nameFor = user => exports.isDiscord(user) && exports.nameOf(user) ? plain(exports.nameOf(user)) : exports.who(user)

// The custom id of a board's card, for "View board" buttons (announcements, replies): an event, scenario or tour, or a
// cumulative board (aggregate, target 'main', the arcade's front page, or a category id)
exports.boardView = (kind, target) => ({
    arcade: `arcade_event_${target}`, scenario: `scenario_${target}`, tour: `tour_${target}`, mprace: `mprace_${target}`, fullgame: `fullgame_${target}`,
    aggregate: `arcade_category_${target == 'main' ? 'overview' : target}`,
})[kind]

// Declared rivals (/times rival): one each; null clears
exports.rivalOf = user => rivals[user]?.rival ?? null
exports.setRival = async (user, rival) => {
    const value = rival ? { rival, setAt: Date.now() } : null
    await database.ref(`rivals/${user}`).set(value)
    if (value) rivals[user] = value
    else delete rivals[user]
}

// In-game names seen for a racer (gamertags/)
exports.gamertagsOf = user => Object.values(gamertags[user] ?? {})
exports.addGamertag = async (user, name) => {
    const key = name.toLowerCase().replace(/[.#$\[\]/\s]+/g, '_')
    if (!database || !exports.isDiscord(user) || gamertags[user]?.[key]) return
    await database.ref(`gamertags/${user}/${key}`).set(name)
    ;(gamertags[user] ??= {})[key] = name
}

// YouTube channels -> Discord ids (src/replays.js credits a channel's videos to its owner)
exports.youtubeOwner = channelId => youtube[channelId]?.user ?? null
exports.youtubeLinks = () => youtube
exports.linkYoutube = async (channelId, { user, name, by }) => {
    const value = { user, name: name ?? null, linkedBy: by ?? null, linkedAt: Date.now() }
    await database.ref(`youtube/${channelId}`).set(value)
    youtube[channelId] = value
}
// Relinking a channel also moves the times already credited from its videos
exports.moveYoutubeTimes = async (channelId, user) => {
    const moved = Object.entries(times).filter(([, t]) => t.youtube == channelId && t.user != user)
    for (const [id] of moved) { await database.ref(`times/${id}/user`).set(user); times[id] = { ...times[id], user } }
    return moved.length
}

// Pressing the rating you already gave takes it back
exports.rate = async (kind, target, user, rating) => {
    const ref = database.ref(`feedback/${kind}/${target}/${user}`)
    const same = feedback[kind]?.[target]?.[user]?.rating == rating
    const value = same ? null : { rating, date: Date.now() }
    await ref.set(value)
    feedback[kind] ??= {}
    feedback[kind][target] ??= {}
    if (value) feedback[kind][target][user] = value
    else delete feedback[kind][target][user]
    return !same
}

exports.submitters = () => submitters

// Every saved time, newest first, with its id
exports.allTimes = () => Object.entries(times).map(([id, t]) => ({ id, ...t })).sort((a, b) => b.date - a.date)

// Changes fields of a saved time in place (bulk corrections from /times import)
exports.updateTime = async (id, changes) => {
    await database.ref(`times/${id}`).update(changes)
    times[id] = { ...times[id], ...changes }
}

// Called with (id, the removed time) after a removal (src/credits.js takes back what the time earned)
exports.onRemove = []
exports.removeTime = async id => {
    const removed = times[id]
    await database.ref(`times/${id}`).remove()
    delete times[id]
    for (const fn of exports.onRemove) await fn(id, removed)
}

// Staff times for an arcade event, from the community leaderboard sheet's highlighted staff entries
exports.staffTimes = event => Object.entries(staff[event] ?? {}).map(([key, s]) => ({ name: s.name ?? key, ...s }))

// Who a Discord id is as staff ({ name, from }), from any staff time linked to them; null for everyone else
exports.staffOf = user => {
    for (const event of Object.values(staff)) for (const s of Object.values(event)) if (s.user == user) return { name: s.name, from: s.from }
    return null
}

// Firebase keys can't hold . # $ [ ] /
const staffKey = name => name.replace(/[.#$\[\]/]/g, '_')
// user: their Discord id, when known (the card then shows them as a mention instead of the name)
exports.setStaffTime = async (event, name, seconds, from, user) => {
    const value = { name, seconds, from, ...(user ? { user } : {}) }
    await database.ref(`staff/${event}/${staffKey(name)}`).set(value)
    ;(staff[event] ??= {})[staffKey(name)] = value
}
exports.removeStaffTime = async (event, name) => {
    const key = Object.keys(staff[event] ?? {}).find(k => k == staffKey(name) || staff[event][k].name?.toLowerCase() == name.toLowerCase())
    if (!key) return false
    await database.ref(`staff/${event}/${key}`).remove()
    delete staff[event][key]
    return true
}
