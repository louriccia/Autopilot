// Page builders for the reference commands, as Components V2 messages. Each returns a full payload
// ({ components, files, flags }) so a slash command can reply with it and a select/button can swap it in place.
const path = require('path')
const {
    MessageFlags, AttachmentBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle,
    ContainerBuilder, TextDisplayBuilder, SectionBuilder, ThumbnailBuilder, MediaGalleryBuilder, SeparatorBuilder,
} = require('discord.js')
const data = require('./data.js')
const records = require('../records.js')
const viewer = require('../viewer.js')
const credits = require('../credits.js')
const emoji = require('../data/discord/emoji.js')
const garage = require('./garage.js')
const speedrun = require('../speedrun.js')
const achievements = require('../achievements.js')

const ROOT = path.join(__dirname, '../..')
const DEFAULT_COLOR = 0x3B88C3
// Discord's cap on the total text in one Components V2 message
const TEXT_LIMIT = 4000

const PLANET_COLORS = {
    'jakku': 0xD9822B,
    'lantaana': 0x3E9E4F,
    'ando-prime': 0x9CC9E6,
    'sentinel-i': 0xB5C93A,
    'crait': 0xC8333A,
    'derven-acos': 0x7B5BC4,
    'tatooine': 0xE3C07A,
}

const categoryEmoji = c => emoji.named(c.emoji)
const MODE_EMOJI = { 'Race': emoji.event.race }

// A track's "Speeders + Podracer" as the class emojis it covers
const SPEEDERS = ['Speeder Bike', 'Landspeeder', 'Skim Speeder']
const vehiclesEmoji = vehicles => [
    ...(vehicles.includes('Speeders') ? SPEEDERS : []),
    ...(vehicles.includes('Podracer') ? ['Podracer'] : []),
].map(c => emoji.vehicle[c]).join('')
const cls = c => emoji.vehicle[c] ?? ''
const crumbs = (...parts) => `-# ${parts.join(' / ')}`
// Base ability energy (3) plus the Battery upgrade's +13 at level 10
const MAX_ENERGY = 16
// Seconds -> the game's time format, to hundredths: 70.41 -> "1:10.41", 56.84 -> "56.84"
const formatTime = records.formatTime
// A part's description as displayed: bold keywords with their icons (rich), else the plain text. Menus can't
// render either, so they keep using p.description.
const partText = p => (p.rich ?? p.description).replace(/\{emoji:(\w+)\}/g, (_, name) => emoji.named(name))
// How something unlocks, as the last line of a card's header
const unlockLine = text => text ? `-# ${emoji.named('lock')} ${text}` : null
// A build's or style's abilities (by name) as ability records
const abilitiesOf = x => (x.abilities ?? []).map(a => data.abilityByName(a.name)).filter(Boolean)
const laps = n => n ? `${n} lap${n == 1 ? '' : 's'}` : null
// The game's 10-segment level bar (7 short then 3 tall), drawn as 5 emojis of two segments each — ss/st/tt
// for the pair's shapes plus how many of the two are filled. See stat_segments in tools/import_swgr.py.
const segments = level => Array.from({ length: 5 }, (_, p) => {
    const kinds = [2 * p, 2 * p + 1].map(i => i < 7 ? 's' : 't').join('')
    return emoji.named(`${kinds}${Math.max(0, Math.min(2, level - 2 * p))}`)
}).join('')

// Media can only show files uploaded with the message; this keeps the file names unique.
class Files {
    constructor() { this.list = [] }
    add(asset) {
        if (!asset) return null
        const name = asset.replace(/\//g, '-')
        if (!this.list.some(f => f.name == name)) this.list.push(new AttachmentBuilder(path.join(ROOT, asset), { name }))
        return `attachment://${name}`
    }
}

// --- building blocks ---

// Text already on a card (Discord counts every text display toward its 4000 characters)
const textLength = container => {
    let n = 0
    const walk = c => { if (c.type == 10) n += c.content.length; (c.components ?? []).forEach(walk); if (c.accessory) walk(c.accessory) }
    walk(container.toJSON())
    return n
}
// Community times (src/records.js): one line per person's best, the time linked to its proof when there is one
const boardTime = s => `**\`${formatTime(s)}\`**`
const place = rank => rank <= 10 ? emoji.named(`place_${rank}`) : `**#${rank}**`
// A time's platform as the game's logo (platform_PC / _PS5 / _Xbox); anything else in words
const platformMark = p => !p ? '' : records.PLATFORMS.includes(p) ? ` ${emoji.named(`platform_${p}`)}` : ` / ${p}`
// A racer on a leaderboard: the viewer as a mention (Discord highlights it for them), everyone else by name, linked to
// their speedrun.com profile when they've linked one; an unlinked src runner as records.who shows them. A racer whose
// name isn't known yet (no profile, not in the member cache) stays a mention.
const racerName = user => {
    if (!records.isDiscord(user)) return records.who(user)
    const name = user != viewer.id() && records.nameOf(user)
    if (!name) return `<@${user}>`
    const src = speedrun.profileOf(user)
    return src ? `[${records.escape(name)}](<${src}>)` : records.escape(name)
}
// Boards show what changed lately: runs from the last day are marked new, and racers who moved over the last three
// days get an arrow up or down (their place on the board as its runs stood then: records.leaderboard's before), so a
// run is new on its first day and an arrow up for two more
const DAY = 24 * 60 * 60 * 1000
const MOVED = 3 * DAY
const fresh = t => t.date > Date.now() - DAY ? ` ${emoji.newRecord}` : ''
const moved = (rank, was) => !was || was == rank ? '' : ` ${emoji.named(was > rank ? 'chevron_up' : 'chevron_down')}`
const ranksBefore = board => Object.fromEntries(board.map(t => [t.user, t.rank]))
const RATINGS = { up: 'thumbsUp', neutral: 'thumbsNeutral', down: 'thumbsDown' }
// The viewer's declared rival (/times rival) gets the rival marker; the racer's own rating of the board (the thumbs)
// follows their platform; a full-game run says its difficulty. Moved (t.was: their place a day ago) and new sit
// between the time and the name, new alone when both: place, time, moved or new, name, platform, rating
// A tour's times also show who raced (the character's headshot, before the name), an underdog run (the game's underdog
// icon; podium runs go unmarked) and a race's layout other than the standard one (mines, Scorching), after the time.
const LAYOUT_EMOJI = { mines: 'ab_Mines', scorching: 'cond_Burning' }
// A speeder tour's time also shows its vehicle class's icon, first.
const vehicleMark = id => (c => c ? cls(c.name) : '')(id && data.vehicleClassById(id))
const tourMarks = t => [vehicleMark(t.vehicle), t.run == 'underdog' && emoji.named('run_Underdog'), t.layout && emoji.named(LAYOUT_EMOJI[t.layout])].filter(Boolean).join('')
const characterMark = t => (r => r ? `${face(r.name)} ` : '')(t.character && data.racer(t.character))
const timeLine = (t, rank) => {
    const rating = t.kind && RATINGS[records.ratingOf(t.kind, t.target, t.user)]
    const marks = tourMarks(t)
    return `${place(rank)} ${t.proof ? `[${boardTime(t.time)}](<${t.proof}>)` : boardTime(t.time)}${marks ? ` ${marks}` : ''}${(t.date && fresh(t)) || moved(rank, t.was)} ${characterMark(t)}${racerName(t.user)}${t.user == records.rivalOf(viewer.id()) ? ` ${emoji.named('rival')}` : ''}${platformMark(t.platform)}${rating ? ` ${emoji[rating]}` : ''}${t.difficulty ? ` *${t.difficulty}*` : ''}`
}
// A board's open bounties (/bounty): the pot, the time to beat and when it ends
// (at the top of its leaderboard): "[bounty] 54.00 [credits] 100 (expires in 14 days)"
const bountyLines = (kind, target) => credits.openBounties(kind, target).map(b =>
    `${emoji.named('bounty')} ${boardTime(b.under)} ${emoji.named('credits')} **${b.pot.toLocaleString('en-US')}** (expires <t:${Math.floor(b.expires / 1000)}:R>)`)

// The public message for a newly posted bounty (the card's "Set a bounty" and /bounty post)
function bountyPosted(b) {
    // An event, scenario or tour's final, with its planet; a full-game category; or a cumulative board (all 50, or a
    // category), won by a racer's total
    const what = b.kind == 'aggregate'
        ? (set => `the first total under ${boardTime(b.under)} across **${setIcon(set)} ${set.label}**`)(data.boardSet(b.target))
        : b.kind == 'fullgame' ? `the first **${data.fullGameCategory(b.target).name}** run under ${boardTime(b.under)}`
        : b.kind == 'mprace' ? (r => `the first run under ${boardTime(b.under)} on **${emoji.planet[r.planet]} ${r.name}** (${data.tour(r.tour).name})`)(data.tourRace(b.target))
        : b.kind == 'tour' ? (t => `the first final under ${boardTime(b.under)} in the **${t.name}** (${emoji.planet[t.final.planet]} ${data.track(t.final.track).name})`)(data.tour(b.target))
        : (item => `the first run under ${boardTime(b.under)} on **${[emoji.planet[item.planet], item.name].filter(Boolean).join(' ')}**`)(b.kind == 'arcade' ? data.event(b.target) : data.scenario(b.target))
    return {
        content: [`**${emoji.named('bounty')} Bounty posted**`,
            `**${emoji.named('credits')} ${b.pot.toLocaleString('en-US')}** for ${what} with a screenshot or video`,
            `-# expires <t:${Math.floor(b.expires / 1000)}:R>${b.postedBy == credits.HOUSE ? ` / posted by Autopilot${b.why ? `: ${b.why}` : ''}` : ''}`].join('\n'),
        allowedMentions: { parse: [] },
    }
}
// A board's community times as shown: the top 5, plus whoever is looking (src/viewer.js) with the places either side
// of theirs, and their rival if they're further down; each with its place a day ago (was)
// run, character, vehicle: a tour board's podium or underdog runs, one character's, one vehicle class's only
const shownTimes = (kind, target, { run, character, vehicle } = {}) => {
    const was = ranksBefore(records.leaderboard(kind, target, { before: Date.now() - MOVED, run, character, vehicle }).map((t, i) => ({ ...t, rank: i + 1 })))
    const board = records.leaderboard(kind, target, { run, character, vehicle }).map((t, i) => ({ ...t, rank: i + 1, was: was[t.user] }))
    const me = viewer.id(), rival = records.rivalOf(me)
    const mine = board.find(t => t.user == me)?.rank
    return board.filter(t => t.rank <= 5 || (mine && Math.abs(t.rank - mine) <= 1) || (rival && t.user == rival))
}
// A board's size, the last line under its leaderboard: everyone with a time there and every time saved there, slower
// ones included, and how many came in the last day ("-# 22 racers / 31 times / 2 today"); null with none yet
function boardCount(kind, target) {
    const all = records.allTimes().filter(t => t.kind == kind && t.target == target)
    if (!all.length) return null
    const racers = new Set(all.map(t => t.user)).size
    const today = all.filter(t => t.date > Date.now() - DAY).length
    return `-# ${racers} racer${racers == 1 ? '' : 's'} / ${all.length} time${all.length == 1 ? '' : 's'}${today ? ` / ${today} today` : ''}`
}
// Submit a time, then rate the event / scenario with the three thumbs (counts on the buttons), then the matching
// speedrun.com board (src/speedrun.js) when there is one, as its trophy icon alone
function recordButtons(kind, target) {
    const counts = records.feedbackCounts(kind, target)
    const src = speedrun.boardUrl(kind, target)
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`time_open_${kind}_${target}`).setLabel('Submit').setEmoji(emoji.named('stopwatch')).setStyle(ButtonStyle.Primary),
        ...[['up', emoji.thumbsUp], ['neutral', emoji.thumbsNeutral], ['down', emoji.thumbsDown]].map(([r, e]) =>
            new ButtonBuilder().setCustomId(`rate_${kind}_${target}_${r}`).setLabel(String(counts[r])).setEmoji(emoji.component(e)).setStyle(ButtonStyle.Secondary)),
        ...(src ? [new ButtonBuilder().setURL(src).setEmoji(emoji.component(emoji.named('src'))).setStyle(ButtonStyle.Link)] : []))
}
// A board's leaderboard text with "Set a bounty" beside it (like the track button beside an event's details), which
// posts a bounty on the board from your credits (interactions/bounty.js)
function addLeaderboard(container, kind, target, content) {
    container.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(text(content))
        .setButtonAccessory(new ButtonBuilder().setCustomId(`bounty_open_${kind}_${target}`).setEmoji(emoji.component(emoji.named('bounty'))).setStyle(ButtonStyle.Secondary)))
}

const text = content => new TextDisplayBuilder().setContent(content)
const separator = () => new SeparatorBuilder()

// A heading block with an image on the right, or plain text when there's no image.
function header(container, lines, image) {
    const content = lines.filter(Boolean).join('\n')
    if (!image) return container.addTextDisplayComponents(text(content))
    return container.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(text(content))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(image)))
}

function gallery(container, image) {
    if (image) container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(item => item.setURL(image)))
    return container
}

function page(container, files, rows) {
    if (rows.length) container.addActionRowComponents(...rows)
    return { components: [container], files: files.list, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }
}

// Menus are stacked like breadcrumbs, broadest at the top: category > event for arcade, planet > track >
// that track's events for the world pages. Cross-link buttons go last.
//
// options: [{ label, value, description?, emoji? }] where emoji is a <:name:id> string
function select(customId, placeholder, options, current) {
    return new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId(customId)
            .setPlaceholder(placeholder)
            .addOptions(options.slice(0, 25).map(({ emoji: e, ...o }) => ({ ...o, emoji: emoji.component(e), default: o.value == current })))
    )
}

// specs: [customId, label, emoji?]
function buttons(...specs) {
    return new ActionRowBuilder().addComponents(specs.map(([customId, label, e]) => {
        const button = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(ButtonStyle.Secondary)
        if (e) button.setEmoji(emoji.component(e))
        return button
    }))
}

// A cumulative board's icon (data.boardSets): the stopwatch for the main 50, else its category's
const setIcon = set => set.category ? categoryEmoji(set.category) : emoji.named('stopwatch')

// The leaderboards' menus stack like breadcrumbs: on top, the kind of board (boardsSelect: arcade, scenarios, full game,
// multiplayer; boards_<kind>, interactions/boards.js), then the boards of the kind the card is (the arcade's
// categories, the scenarios, speedrun.com's full-game categories, the tours), then on arcade cards the events.
const BOARD_KINDS = () => [
    ['arcade', 'Arcade', `${data.events.length} events, their categories and all ${data.boardSet('main').items.length} together`, emoji.named('stopwatch')],
    ['scenario', 'Scenarios', `${data.scenarios.length} scenarios`, emoji.event.race],
    ['fullgame', 'Full game', `speedrun.com's ${data.fullGame.length} full-game categories, real time`, emoji.named('src')],
    ['tour', 'Multiplayer', 'Every race of the tours, and each tour\'s final', emoji.planet[data.tours[0]?.final.planet]],
]
// The arcade and the scenarios, which open boards over all of theirs, show the viewer's place in those points standings
// like the category menu (setEmoji)
function boardsSelect(current) {
    const me = viewer.id()
    const sets = { arcade: () => data.boardSet('main'), scenario: SCENARIO_SET }
    return select('boards', 'Leaderboards', BOARD_KINDS().map(([value, label, description, e]) => ({ label, value, description, emoji: (sets[value] && setEmoji(sets[value](), me)) ?? e })), current)
}
// A single board's option: the viewer's place on it (place_1-10, else the tick) like an event's, and its record
const placedEmoji = (kind, id, fallback) => {
    const me = viewer.id()
    const rank = me ? records.leaderboard(kind, id).findIndex(t => t.user == me) + 1 : 0
    return rank ? rank <= 10 ? emoji.named(`place_${rank}`) : emoji.named('tick') : fallback
}
const recordLine = (kind, id) => (board => board[0] ? `Record ${formatTime(board[0].time)} · ${board.length} racer${board.length == 1 ? '' : 's'}` : 'No times yet')(records.leaderboard(kind, id))

// The categories, after an Overview option back to the arcade's front page (value 'overview'); each says how many of
// its events the viewer has a time on ("3/6 events")
function categorySelect(current = 'overview') {
    const me = viewer.id()
    const mine = new Set(me ? records.allTimes().filter(t => t.user == me && t.kind == 'arcade').map(t => t.target) : [])
    const count = set => me ? `${set.items.filter(e => mine.has(e.id)).length}/${set.items.length} events` : `${set.items.length} events`
    return select('arcade_category', 'Browse a category', data.boardSets.map(set => set.id == 'main'
        ? { label: 'Overview', value: 'overview', description: `${count(set)}: the cumulative leaderboard`, emoji: setEmoji(set, me) ?? setIcon(set) }
        : { label: set.name, value: set.id, description: count(set), emoji: setEmoji(set, me) ?? setIcon(set) }), current)
}

// How the viewer stands on a whole set of boards (an arcade set, or the scenarios): their place in the set's points
// standings (records.points) when that's in the top 10, which needs no time on every board; otherwise, once they have
// a time on every event, their worst medal across them (the tick if any is below bronze). null without either.
function setEmoji(set, me) {
    if (!me) return null
    const rank = records.points(kindOf(set), set.items.map(e => e.id)).find(s => s.user == me)?.rank
    if (rank <= 10) return emoji.named(`place_${rank}`)
    if (!set.items[0]?.medals) return null
    const bests = set.items.map(e => records.leaderboard('arcade', e.id).find(t => t.user == me))
    if (bests.some(t => !t)) return null
    const medals = ['gold', 'silver', 'bronze']
    const worst = Math.max(...set.items.map((e, i) => { const m = medals.findIndex(m => bests[i].time <= e.medals[m].seconds); return m < 0 ? 3 : m }))
    return worst == 3 ? emoji.named('tick') : emoji.medal[medals[worst]]
}

// Each event's emoji is how the viewer stands on it: the best medal their time beats, upgraded to their place
// (place_1 to place_10) once it's gold and in the top 10 (a "1st" on a thin board with a silver time would oversell
// it); the game's tick for a time below bronze; with no time, its vehicle class
const standingEmoji = (e, time, rank) => {
    const medal = ['gold', 'silver', 'bronze'].find(m => time <= e.medals[m].seconds)
    return medal == 'gold' && rank <= 10 ? emoji.named(`place_${rank}`) : medal ? emoji.medal[medal] : emoji.named('tick')
}
function eventSelect(events, current) {
    const me = viewer.id()
    return select('arcade_event', 'Pick an event',
        events.map(e => {
            const board = me ? records.leaderboard('arcade', e.id) : []
            const rank = board.findIndex(t => t.user == me) + 1
            return {
                label: e.name,
                value: e.id,
                description: `${data.track(e.track).name} · ${e.vehicle} · Gold ${e.medals.gold.time}`.slice(0, 100),
                emoji: rank ? standingEmoji(e, board[rank - 1].time, rank) : emoji.vehicle[e.vehicleClass],
            }
        }), current)
}

function planetSelect(current) {
    return select('planet', 'Pick a planet',
        data.planets.map(x => ({ label: x.name, value: x.id, description: x.tagline.slice(0, 100), emoji: emoji.planet[x.id] })), current)
}

// A variant as the cards show it: plain Forward is implied (nothing), Reverse is the game's reverse icon, Rally is
// spelled out, and the layout type (Mines / Precision / Podracer) follows unless the context already says it.
//   "Forward" -> ""   "Reverse with mines" -> "[reverse] Mines"   "Precision Forward" -> "Precision"
function variantLabel(v, { type = true } = {}) {
    const dir = v.match(/Forward|Reverse|Rally/)?.[0] ?? 'Forward'
    const kind = v.startsWith('Precision') ? 'Precision' : v.startsWith('Podracer') ? 'Podracer' : v.endsWith(' with mines') ? 'Mines' : ''
    return [dir == 'Reverse' && emoji.named('reverse'), dir == 'Rally' && 'Rally', type && kind].filter(Boolean).join(' ')
}

// The header's variants line: every variant beyond plain Forward — "[reverse] / Rally / Mines / Precision / Podracer"
function variantGroups(variants) {
    const labels = variants.map(v => variantLabel(v)).filter(Boolean)
    return labels.length ? labels.join(' / ') : null
}

const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th')
const when = n => n == 0 ? 'from the start' : `after ${n} event${n == 1 ? '' : 's'}`
// An event's lap setting: "2" -> "(2 laps)"; "unlimited" (takedown events run on time) -> nothing
const eventLaps = l => /^\d+$/.test(l) ? `(${laps(+l)})` : ''

// Discord strips leading spaces, so spacing uses em spaces (U+2003), which it keeps
const INDENT = '\u2003\u2003'

function trackSelect(tracks, current) {
    return select('track', 'Pick a track',
        tracks.map(t => ({ label: t.name, value: t.id, description: `${t.format} · ${t.vehicles}`, emoji: emoji.planet[t.planet] })), current)
}


// --- arcade ---

// The main arcade set: every event but the Deluxe pack's (paid extras not everyone has)
const MAIN_EVENTS = () => data.boardSet('main').items

// A cumulative board (data.boardSets: the arcade's front page over the main set, or a category) has three views,
// switched by the buttons under it (cumulativeView): points standings, total time, and each event's podium.
//
// The scenarios get the same board over all of them (scenariosOverview): a set of kind 'scenario', which has no medals.
// A set's boards are its kind's ('arcade' unless it says)
const SCENARIO_SET = () => ({ id: 'scenarios', kind: 'scenario', name: 'Scenarios', items: data.scenarios })
const kindOf = set => set.kind ?? 'arcade'
const itemsWord = set => set.kind == 'scenario' ? 'scenarios' : 'events'

// Time: the summed medal times (arcade), then everyone with a time on all of the events by their summed bests (top 10,
// the viewer and their rival), fastest first
function cumulativeBoard(set) {
    const ids = set.items.map(e => e.id)
    const { ranked } = records.cumulative(kindOf(set), ids)
    const was = ranksBefore(records.cumulative(kindOf(set), ids, { before: Date.now() - MOVED }).ranked)
    const me = viewer.id(), rival = records.rivalOf(me)
    const board = [
        ...(set.items[0]?.medals ? ['gold', 'silver', 'bronze'] : []).map(m => {
            const seconds = set.items.reduce((n, e) => n + e.medals[m].seconds, 0)
            return { seconds, line: `${emoji.medal[m]} ${boardTime(seconds)} ${m[0].toUpperCase() + m.slice(1)} medals` }
        }),
        ...ranked.filter(t => t.rank <= 10 || t.user == me || t.user == rival).map(t => ({ seconds: t.time, line: timeLine({ ...t, was: was[t.user] }, t.rank) })),
    ].sort((a, b) => a.seconds - b.seconds)
    return [...board.map(b => b.line), `-# Total time across all ${set.items.length} ${itemsWord(set)}`]
}

// Points, which count without a time on every event: each event's top 5 score records.POINTS by place, summed (top 10,
// the viewer and their rival)
function pointsBoard(set) {
    const ids = set.items.map(e => e.id)
    const ranked = records.points(kindOf(set), ids)
    const was = ranksBefore(records.points(kindOf(set), ids, { before: Date.now() - MOVED }))
    const me = viewer.id(), rival = records.rivalOf(me)
    return [
        ...ranked.filter(s => s.rank <= 10 || s.user == me || s.user == rival).map(s =>
            `${place(s.rank)} **${s.points.toLocaleString('en-US')}** pts${moved(s.rank, was[s.user])} ${racerName(s.user)}${s.user == rival ? ` ${emoji.named('rival')}` : ''}`),
        `-# ${records.POINTS.map((p, i) => `${place(i + 1)} ${p}`).join(' ')} (${(set.items.length * records.POINTS[0]).toLocaleString('en-US')} max)`,  // the points each place on an event scores, and the most there are
    ]
}

// Podiums: each event's top 3, PODIUM_PAGE events a page (the whole of the main set would go past Discord's 4000
// characters). A timesheet's two 25-option menus (recent runs and bops) take much of that 4000 too, so it shows
// fewer: past it, Discord answers the redraw with Unknown interaction
const PODIUM_PAGE = 12, TIMESHEET_PODIUM_PAGE = 6
function podiumsBoard(set, page, perPage) {
    const rival = records.rivalOf(viewer.id())
    const shown = set.items.slice(page * perPage, (page + 1) * perPage)
    return [
        ...shown.map(e => {
            const top = records.leaderboard(kindOf(set), e.id).slice(0, 3)
            // 2nd and 3rd as their gap to 1st
            return `${emoji.planet[e.planet]} **${e.name}**\n-# ${top.length ? top.map((t, i) => `${i ? `\`+${formatTime(t.time - top[0].time)}\`` : boardTime(t.time)}${fresh(t)} ${racerName(t.user)}${t.user == rival ? ` ${emoji.named('rival')}` : ''}`).join(' ') : 'No times yet'}`
        }),
        set.items.length > perPage && `-# ${itemsWord(set) == 'events' ? 'Events' : 'Scenarios'} ${page * perPage + 1}-${page * perPage + shown.length} of ${set.items.length}`,
    ].filter(Boolean)
}

// [view, label, icon]: the game's Championship crown for points, the stopwatch for time, the game's Position keyword (a racer on a step) for podiums
const CUMULATIVE_VIEWS = [['points', 'Points', 'crown'], ['time', 'Time', 'stopwatch'], ['podiums', 'Podiums', 'podium']]
// The view a card's cumulative board is showing (its disabled view button), so moving to another category keeps it
const cumulativeView = message => {
    const find = c => !c ? null : Array.isArray(c) ? c.map(find).find(Boolean)
        // (not a page turner, which has a page after the racer: a timesheet's racer id is digits too)
        : c.custom_id?.startsWith('board_') && c.disabled && c.custom_id.split('_').length == 4 ? c.custom_id.split('_')[1] : find(c.components)
    return find(message?.components?.map(c => c.toJSON?.() ?? c))
}

// The cumulative board in its view, its open bounties first (the bounty button beside it on Time), then the view buttons
// (and the podiums' page turners): board_<view>_<target>_<racer>[_<page>], the racer being whose timesheet the card is
// ('-' for none)
function addCumulative(container, set, { view = 'points', page = 0, racer } = {}) {
    const target = set.id
    view = CUMULATIVE_VIEWS.some(([v]) => v == view) ? view : 'points'
    const perPage = racer ? TIMESHEET_PODIUM_PAGE : PODIUM_PAGE
    const pages = Math.ceil(set.items.length / perPage)
    page = Math.min(Math.max(+page || 0, 0), pages - 1)
    const lines = view == 'time' ? cumulativeBoard(set) : view == 'podiums' ? podiumsBoard(set, page, perPage) : pointsBoard(set)
    // the overview / timesheet lists its open bounties on Time only
    // (no bounties over the scenarios: aggregate bounties are on the arcade's sets only)
    const bounties = kindOf(set) == 'arcade' && (target != 'main' || view == 'time')
    const content = [...(bounties ? bountyLines('aggregate', target) : []), ...lines].join('\n')
    // the bounty button only on total time, which is what a bounty here is won on
    if (view == 'time' && kindOf(set) == 'arcade') addLeaderboard(container, 'aggregate', target, content)
    else container.addTextDisplayComponents(text(content))
    const id = `board_%_${target}_${racer?.id ?? '-'}`
    const button = (customId, label, icon, current) => new ButtonBuilder().setCustomId(customId).setLabel(label)
        .setEmoji(emoji.component(emoji.named(icon))).setStyle(current ? ButtonStyle.Primary : ButtonStyle.Secondary).setDisabled(!!current)
    const row = new ActionRowBuilder().addComponents(CUMULATIVE_VIEWS.map(([v, label, icon]) => button(id.replace('%', v), label, icon, v == view)))
    if (view == 'podiums' && pages > 1) row.addComponents(
        new ButtonBuilder().setCustomId(`${id.replace('%', 'podiums')}_${page - 1}`).setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(page == 0),
        new ButtonBuilder().setCustomId(`${id.replace('%', 'podiums')}_${page + 1}`).setLabel('▶').setStyle(ButtonStyle.Secondary).setDisabled(page == pages - 1))
    container.addActionRowComponents(row)
}

// The arcade's front page and a racer's timesheet in one card (/arcade, the category menu's Overview, /timesheet):
// their profile (credits and backer; events with a time over the main set as a stat bar; medals and podium places;
// their rival and the head to head), then the all-events leaderboard, with the categories in the menu.
// racer: { id, name, avatar } (the viewer, or /timesheet's racer); without one, just the leaderboard.
// view: the cumulative board's { view, page } (addCumulative)
function arcadeOverview(racer, view) {
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const events = MAIN_EVENTS()
    const gap = '​'  // a blank line (empty lines are dropped)
    if (racer) {
        const results = arcadeResults(racer.id)
        const mine = events.map(e => results[e.id]).filter(Boolean)
        const count = (key, value) => mine.filter(r => r[key] == value).length
        const rival = records.rivalOf(racer.id)
        const points = records.points('arcade', events.map(e => e.id)).find(s => s.user == racer.id)
        // medals and podium places they have none of are left out
        const counts = list => list.filter(([, n]) => n).map(([icon, n]) => `${icon} ${n}`).join(' / ')
        header(container, [
            `# ${racer.name}`,
            creditsLine(racer.id),
            gap,
            // the game's tick once they have them all
            `${mine.length}/${events.length} events ${mine.length == events.length ? emoji.named('tick') : segments(Math.round(mine.length / events.length * 10))}`,
            mine.length && `${emoji.named('stopwatch')} ${boardTime(mine.reduce((n, r) => n + r.time, 0))}`,  // their bests summed
            points && `${emoji.named('crown')} **${points.points.toLocaleString('en-US')}** pts / ${ordinal(points.rank)}`,  // their points and place in the standings
            counts(['gold', 'silver', 'bronze'].map(m => [emoji.medal[m], count('medal', m)])),
            counts([1, 2, 3].map(n => [place(n), count('rank', n)])),
            ...(rival ? [gap, `${emoji.named('rival')} ${racerName(rival)}`, rivalSummary(headToHead(events, results, arcadeResults(rival)), racer.id == viewer.id())] : []),
        ], racer.avatar)
    } else {
        header(container, ['## Arcade'])
    }
    container.addSeparatorComponents(separator())
    addCumulative(container, data.boardSet('main'), { ...view, racer })
    const recent = racer && [recentSelect(racer.id), bopSelect(racer.id)]
    return page(container, files, [boardsSelect('arcade'), categorySelect(), ...(recent ?? [])].filter(Boolean))
}

// "3 hours ago" (menus can't show Discord's live timestamps, so this is as of the card's drawing)
const ago = ms => {
    const units = [['year', 365 * 864e5], ['month', 30 * 864e5], ['day', 864e5], ['hour', 36e5], ['minute', 6e4]]
    const [unit, size] = units.find(([, size]) => Date.now() - ms >= size) ?? []
    if (!unit) return 'just now'
    const n = Math.floor((Date.now() - ms) / size)
    return `${n} ${unit}${n == 1 ? '' : 's'} ago`
}

// A racer's latest arcade runs (up to 25, newest first) as a menu that opens each one's board: the event and time, then
// where it places on the board now, what it took off their previous best there (or that it was their first), and when
// it happened. Values carry the run's position (<event>:<n>), since one event can appear more than once; arcade.js
// drops it.
function recentSelect(userId) {
    const mine = records.allTimes().filter(t => t.kind == 'arcade' && t.user == userId && data.event(t.target))
    if (!mine.length) return null
    return select('arcade_event_recent', 'See recent runs', mine.slice(0, 25).map((t, i) => {
        const e = data.event(t.target)
        const before = Math.min(...mine.filter(o => o.target == t.target && o.date < t.date).map(o => o.time))
        const gain = before == Infinity ? 'first time' : t.time < before ? `−${formatTime(before - t.time)}` : null
        const rank = records.leaderboard('arcade', t.target).filter(o => o.user != userId && o.time < t.time).length + 1
        return {
            label: `${e.name} ${formatTime(t.time)}`,
            value: `${e.id}:${i}`,
            description: [ordinal(rank), gain, ago(t.date)].filter(Boolean).join(' · '),
            emoji: standingEmoji(e, t.time, rank),  // as in the event menus, for this run's time and place
        }
    }))
}

// The boards where others last passed a racer (bops: a run faster than the racer's best at the time, by someone who
// wasn't already ahead) since their own last personal best there, up to 25, latest first, one option per board: who
// passed them (the latest first, or their declared rival, who gets the rival marker), their place there now and when.
// A new personal best answers them all, so the board drops out until someone passes it. Opens the board like
// recentSelect (<event>:<n>).
function bopSelect(userId) {
    const all = records.allTimes().filter(t => t.kind == 'arcade' && data.event(t.target)).reverse()  // oldest first
    const boards = new Map()
    for (const target of new Set(all.filter(t => t.user == userId).map(t => t.target))) {
        const best = {}
        let bops = [], was
        for (const t of all.filter(t => t.target == target)) {
            const mine = best[userId]
            if (t.user == userId && t.time < (mine ?? Infinity)) {
                bops = []
                was = Object.entries(best).filter(([u, time]) => u != userId && time < t.time).length + 1  // their place then
            }
            else if (t.user != userId && mine != null && t.time < mine && (best[t.user] ?? Infinity) >= mine) bops.push(t)
            best[t.user] = Math.min(best[t.user] ?? Infinity, t.time)
        }
        if (bops.length) boards.set(target, { bops: bops.reverse(), was })  // latest first (each racer once: they're ahead since)
    }
    if (!boards.size) return null
    const name = t => records.nameOf(t.user) ?? t.srcName ?? String(t.user).match(/^src:guest:(.*)$/)?.[1] ?? 'someone'
    const rival = records.rivalOf(userId)
    const latest = [...boards].sort(([, a], [, b]) => b.bops[0].date - a.bops[0].date).slice(0, 25)
    return select('arcade_event_bops', 'See recent bops', latest.map(([target, { bops, was }], i) => {
        const e = data.event(target)
        const board = records.leaderboard('arcade', target)
        const rank = board.findIndex(t => t.user == userId) + 1
        const lead = bops.find(t => t.user == rival) ?? bops[0]
        const others = bops.length - 1
        return {
            label: `${e.name} · ${name(lead).slice(0, 70 - e.name.length)}${others ? ` and ${others} other${others == 1 ? '' : 's'}` : ''}`,
            value: `${e.id}:${i}`,
            // the place their personal best took, where it is now, and when the latest of them passed it
            description: `${ordinal(was)} → ${ordinal(rank)} · last passed ${ago(bops[0].date)}`,
            // the rival marker when their rival is among them, else their own standing there now, as in the event menus
            emoji: lead.user == rival ? emoji.named('rival') : standingEmoji(e, board[rank - 1].time, rank),
        }
    }))
}

function arcadeCategory(categoryId, view) {
    const set = data.boardSet(categoryId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Arcade'), `## ${setIcon(set)} ${set.name}`], files.add(set.category.icon))

    // The cumulative board (addCumulative), with the bounty button beside it and its views under it
    container.addSeparatorComponents(separator())
    addCumulative(container, set, view)
    return page(container, files, [boardsSelect('arcade'), categorySelect(categoryId), eventSelect(set.items)])
}

// A build section (arcade events and scenarios): vehicle and speed as a heading, the six upgrade stats as bare bars
// (icon + segments), max energy, abilities, with the class's animation on the right; then the parts.
// Whether a card message currently shows its build's details (its button offers to hide them), so a redraw of the
// same card (a rating, a submission, a bounty) keeps them as they were
const buildExpanded = message => /"details_[^"]*_hide"/.test(JSON.stringify(message?.components?.map(c => c.toJSON?.() ?? c) ?? []))
// Likewise a scenario card's schedule (schedule_<target>_<show|hide>), and both together for redraws: { expanded, schedule }
const scheduleShown = message => /"schedule_[^"]*_hide"/.test(JSON.stringify(message?.components?.map(c => c.toJSON?.() ?? c) ?? []))
// A tour board's view (runsRow): the runs_ button that's disabled is the run shown, and every runs_ button carries the
// character and vehicle filters (runs_<kind>_<target>_<run>_<character>_<vehicle>, 'all' for none)
const tourView = message => {
    const find = c => Array.isArray(c) ? c.map(find).find(Boolean) : c && typeof c == 'object'
        ? (/^runs_/.test(c.custom_id ?? '') && c.disabled ? c.custom_id : find(Object.values(c))) : null
    const [, , , run, character, vehicle] = (find(message?.components?.map(c => c.toJSON?.() ?? c) ?? []) ?? '').split('_')
    return tourFilters({ runs: run, character, vehicle })
}
// A view's filters, checked: unknown or 'all' -> null
const tourFilters = ({ runs, character, vehicle } = {}) => ({
    runs: records.RUNS.includes(runs) ? runs : null,
    character: character && data.racer(character) ? character : null,
    vehicle: records.VEHICLES.includes(vehicle) ? vehicle : null,
})
const cardState = message => ({ expanded: buildExpanded(message), schedule: scheduleShown(message), ...tourView(message) })

// The build starts condensed: one line (vehicle, speed, how many parts and abilities) with "Show details" beside it,
// like the track line; shown (expanded), the line gets "Hide details" and the full build follows. The state lives in
// the button (details_<kind>_<target>_<show|hide>) and survives redraws of the same card (buildExpanded).
// A build's stats in two columns, in the game's order down each: Cornering / Afterburner / Resilience, then Ramjet /
// Battery / Advanced. As small text (-#), which shrinks the emojis, so both columns fit beside the thumbnail on
// a phone; one en space between them. Max Energy last.
function statLines(build, maxEnergy) {
    const stat = s => `${emoji.named(s.emoji)}${segments(s.level)}`
    const half = Math.ceil(build.length / 2)
    return [
        ...build.slice(0, half).map((s, i) => `-# ${[stat(s), build[half + i] && stat(build[half + i])].filter(Boolean).join(' ')}`),
        `*Max Energy* ${'●'.repeat(maxEnergy)}${'○'.repeat(Math.max(0, MAX_ENERGY - maxEnergy))}`,
    ]
}

function addBuild(container, files, b, title, { kind, target, expanded = false } = {}) {
    // The parts and abilities as their icons, a shorthand for the build (named in the menu when it's shown)
    const icons = [...b.parts.map(x => emoji.named(data.partByName(x.name)?.emoji)), ...abilitiesOf(b).map(a => emoji.named(a.emoji))].filter(Boolean).join('')
    container.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(text([`${cls(b.vehicleClass)} **${title}**`, `${emoji.named(b.speed.emoji)} ${b.speed.value} km/h`, icons].filter(Boolean).join(' / ')))
        .setButtonAccessory(new ButtonBuilder().setCustomId(`details_${kind}_${target}_${expanded ? 'hide' : 'show'}`)
            .setEmoji(emoji.component(emoji.named(expanded ? 'chevron_up' : 'chevron_down')))
            .setStyle(ButtonStyle.Secondary)))
    if (!expanded) return
    header(container, statLines(b.build, b.maxEnergy), files.add(data.vehicleClass(b.vehicleClass)?.gif))
    // The build's parts and abilities, looked up from one menu right under it
    const options = [
        ...b.parts.map(x => data.partByName(x.name)).filter(Boolean).map(p => ({ label: p.name, value: `part:${p.id}`, description: p.description.slice(0, 100), emoji: emoji.named(p.emoji) })),
        ...abilitiesOf(b).map(a => ({ label: a.name, value: `ability:${a.id}`, description: a.description.slice(0, 100), emoji: emoji.named(a.emoji) })),
    ]
    if (options.length) container.addActionRowComponents(select('goto', 'View parts and abilities', options))
}

// expanded: the build's details shown (addBuild)
function arcadeEvent(eventId, { expanded = false } = {}) {
    const e = data.event(eventId)
    const category = data.category(e.category)
    const track = data.track(e.track)
    const planet = data.planet(e.planet)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(PLANET_COLORS[e.planet] ?? DEFAULT_COLOR)

    // Card order: event type and name, where it runs, the vehicle and its build, then the medals to beat.
    header(container, [
        crumbs('Arcade', `${categoryEmoji(category)} ${category.name}`),
        `${MODE_EMOJI[e.mode] ?? ''} **${e.mode}**`.trim(),
        `# ${e.name}`,
        e.description && `*${e.description}*`,
    ], files.add(e.tile))
    // Where it runs: the track's name on a button to its card (with its planet's emoji), the rest of the line beside it
    container.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(text([e.direction == 'Reverse' ? emoji.named('reverse') : e.direction == 'Forward' ? null : e.direction, track.format != 'Point-to-point' && laps(e.laps), e.condition, ...e.notes].filter(Boolean).join(' / ') || '​'))
        .setButtonAccessory(new ButtonBuilder().setCustomId(`track_${track.id}`).setLabel(track.name.slice(0, 80)).setEmoji(emoji.component(emoji.planet[planet.id])).setStyle(ButtonStyle.Secondary)))
    if (e.unlock) container.addTextDisplayComponents(text(unlockLine(e.unlock)))

    container.addSeparatorComponents(separator())
    addBuild(container, files, e, e.vehicle, { kind: 'arcade', target: e.id, expanded })
    // with the details shown: the event's speeder as the game dresses it, in the garage
    const open = expanded && garage.openId(e.livery)
    if (open) container.addActionRowComponents(buttons([open, 'View Livery', emoji.vehicle[e.vehicleClass]]))

    // Leaderboard, fastest first: the medal rivals, staff times (Fuse's logo, or the publisher's), the community's
    // top 5 and the viewer's own best with its neighbours. A viewer with a time sees the medals still ahead of it and
    // only the best one it beats (all three without a time).
    container.addSeparatorComponents(separator())
    const mine = records.leaderboard('arcade', e.id).find(t => t.user == viewer.id())?.time
    const beaten = mine == null ? null : ['gold', 'silver', 'bronze'].find(m => mine <= e.medals[m].seconds)
    const medals = Object.entries(e.medals).filter(([m, x]) => mine == null || m == beaten || mine > x.seconds)
    const board = [
        ...medals.map(([m, x]) => ({ seconds: x.seconds, line: `${emoji.medal[m]} ${boardTime(x.seconds)} ${x.rival}` })),
        ...records.staffTimes(e.id).map(s => ({ seconds: s.seconds, line: `${emoji.named(s.from == 'publisher' ? 'publisher' : 'staff')} ${boardTime(s.seconds)} ${s.user ? racerName(s.user) : s.name}` })),
        ...shownTimes('arcade', e.id).map(t => ({ seconds: t.time, line: timeLine(t, t.rank) })),
    ].sort((a, b) => a.seconds - b.seconds)
    addLeaderboard(container, 'arcade', e.id, [...bountyLines('arcade', e.id), ...board.map(b => b.line), boardCount('arcade', e.id)].filter(Boolean).join('\n'))

    return page(container, files, [
        boardsSelect('arcade'),
        categorySelect(e.category),
        eventSelect(data.eventsInCategory(e.category), e.id),
        recordButtons('arcade', e.id),
    ])
}

// --- tracks ---

function trackInfo(trackId) {
    const t = data.track(trackId)
    const planet = data.planet(t.planet)
    const events = data.eventsOnTrack(t.id)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(PLANET_COLORS[t.planet] ?? DEFAULT_COLOR)

    // "Loop / [vehicles] Speeders + Podracer / 2 laps", then the variants
    const variants = variantGroups(t.variants)
    const headerLines = [
        crumbs('Planets', planet.name),
        `# ${t.name}`,
        [t.format, `${vehiclesEmoji(t.vehicles)} ${t.vehicles}`, laps(t.defaultLaps)].filter(Boolean).join(' / '),
        variants,
        // Tracks the game names separately for running another one backwards
        t.reverseOf && `-# ${t.reverseOf} run in reverse`,
        t.reversedAs && `-# Run in reverse as ${t.reversedAs}`,
    ]
    header(container, headerLines, files.add(planet.image))
    gallery(container, files.add(t.map))

    // Where it's raced, by name only: variants, conditions and laps for each are on the event / scenario pages
    const scenarios = data.scenariosOnTrack(t.id)
    const tours = data.tours.filter(x => x.final.track == t.id || x.stops.some(s => s.tracks.includes(t.id)))
    const finals = tours.filter(x => x.final.track == t.id)
    const raced = [
        tours.length && `-# **Multiplayer**: ${tours.map(x => `${x.name}${x.final.track == t.id ? ' (final)' : ''}`).join(', ')}`,
        scenarios.length && `-# **Scenarios**: ${scenarios.map(sc => `${cls(sc.vehicleClass)} ${sc.name}`).join(', ')}`,
        events.length && `-# **Arcade**: ${events.map(e => `${cls(e.vehicleClass)} ${e.name}`).join(', ')}`,
        t.campaign.length && `-# **Campaign**: ${[...new Set(t.campaign.map(c => c.act))].join(', ')}`,
    ].filter(Boolean)
    if (raced.length) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(['### Raced in', ...raced].join('\n')))
    }

    const rows = [planetSelect(t.planet), trackSelect(data.tracksOnPlanet(t.planet), t.id)]
    if (events.length) rows.push(eventSelect(events))
    if (scenarios.length) rows.push(select('scenario', 'Pick a scenario', scenarios.map(sc => ({ label: sc.name, value: sc.id, description: `${sc.tier} · ${sc.style.name}`, emoji: emoji.vehicle[sc.vehicleClass] }))))
    // a tour that ends here: its final's leaderboard; the tours' races here: theirs
    if (finals.length) rows.push(buttons(...finals.map(x => [`tour_${x.id}`, `${x.name} times`, emoji.named('stopwatch')])))
    const races = data.tourRaces.filter(r => r.track == t.id)
    if (races.length && rows.length < 5) rows.push(select('mprace', 'Multiplayer: pick a race', races.map(r => ({
        label: r.name.slice(0, 100), value: r.id, emoji: placedEmoji('mprace', r.id, emoji.planet[r.planet]),
        description: `${data.tour(r.tour).name} · ${recordLine('mprace', r.id)}`.slice(0, 100) }))))
    return page(container, files, rows)
}

// --- planets ---

function planetInfo(planetId) {
    const p = data.planet(planetId)
    const tracks = data.tracksOnPlanet(p.id)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(PLANET_COLORS[p.id] ?? DEFAULT_COLOR)

    header(container, [crumbs('Planets'), `## ${p.name}`, `**${p.tagline}**`], files.add(p.image))
    container.addTextDisplayComponents(text(p.description))
    container.addTextDisplayComponents(text(`**Conditions:** ${p.conditions.map(c => `${emoji.named(c.emoji)} ${c.name}`).join('   ') || 'None'}`))
    container.addSeparatorComponents(separator())
    // Tracks grouped by the vehicles they support, each group headed by those vehicles' emojis
    const groups = ['Speeders + Podracer', 'Speeders', 'Podracer']
        .map(v => [v, tracks.filter(t => t.vehicles == v)])
        .filter(([, list]) => list.length)
    container.addTextDisplayComponents(text(['**Tracks**', ...groups.map(([v, list]) =>
        [vehiclesEmoji(v), ...list.map(t => `**${t.name}** — ${t.format}`)].join('\n'))].join('\n\n')))

    return page(container, files, [planetSelect(p.id), trackSelect(tracks)])
}

// --- scenarios ---

// The scenarios, after an Overview option (value 'overview') back to the board over all of them, which says how many
// the viewer has a time on, like the arcade's categories
function scenarioSelect(current) {
    const me = viewer.id()
    const mine = me ? data.scenarios.filter(sc => records.leaderboard('scenario', sc.id).some(t => t.user == me)).length : null
    return select('scenario', 'Pick a scenario', [
        { label: 'Overview', value: 'overview', description: `${mine != null ? `${mine}/` : ''}${data.scenarios.length} scenarios: the cumulative leaderboard`, emoji: setEmoji(SCENARIO_SET(), me) ?? emoji.event.race },
        ...data.scenarios.map(sc => ({ label: sc.name, value: sc.id, description: `${sc.tier} · ${data.planet(sc.planet).name} · ${sc.style.name}`.slice(0, 100), emoji: emoji.vehicle[sc.vehicleClass] })),
    ], current)
}

// The board over every scenario (the Leaderboards menu's Scenarios, the picker's Overview): points, total time and
// podiums like the arcade's (addCumulative)
function scenariosOverview(view) {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Scenarios'), `## ${emoji.event.race} Overview`])
    container.addSeparatorComponents(separator())
    addCumulative(container, SCENARIO_SET(), view)
    return page(container, new Files(), [boardsSelect('scenario'), scenarioSelect('overview')])
}

// "Days 1–4", "Day 5"
const dayLabel = d => d.length > 1 && d[d.length - 1] - d[0] == d.length - 1 ? `Days ${d[0]}–${d[d.length - 1]}` : `Day${d.length > 1 ? 's' : ''} ${d.join(', ')}`

// A pool track: its name, then any variants beyond plain Forward ("+ [reverse]" when Forward is in the pool too),
// its conditions and (for races on loop tracks) laps
function poolTrack(t, { laps: showLaps = false } = {}) {
    const track = data.track(t.track)
    const others = t.variants.map(v => variantLabel(v)).filter(Boolean)
    const forward = t.variants.length == 0 || t.variants.some(v => !variantLabel(v))
    return [`**${track.name}**${others.length ? ` ${forward ? '+ ' : ''}${others.join(', ')}` : ''}`,
        (t.conditions ?? []).join(', '),
        showLaps && track.format != 'Point-to-point' && laps(track.defaultLaps)].filter(Boolean).join(' / ')
}

// expanded: the build's details shown (addBuild); schedule: the days shown
function scenarioInfo(scenarioId, { expanded = false, schedule = false } = {}) {
    const sc = data.scenario(scenarioId)
    const planet = data.planet(sc.planet)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(PLANET_COLORS[sc.planet] ?? DEFAULT_COLOR)

    const style = data.styles.find(st => st.name == sc.style.name)
    header(container, [
        crumbs('Scenarios', sc.tier),
        `# ${sc.name}`,
        `*${sc.tagline}*`,
    ], files.add(sc.tile))
    // Where and how hard, beside a button to the character it's named after (like an arcade event's track button)
    const racer = data.racers.find(r => r.name == sc.name)
    sectionWithButton(container, [[`${emoji.planet[planet.id]} ${planet.name}`, sc.difficulty].filter(Boolean).join(' / ')],
        racer && [`character_${racer.id}`, racer.name, face(racer.name)])
    if (sc.unlock) container.addTextDisplayComponents(text(unlockLine(sc.unlock)))
    // The details (which describe the racer style), with the style's name on a button to its card beside them
    if (style) {
        container.addSectionComponents(new SectionBuilder()
            .addTextDisplayComponents(text(sc.details))
            .setButtonAccessory(new ButtonBuilder().setCustomId(`style_${style.id}`).setLabel(style.name.slice(0, 80)).setEmoji(emoji.component(emoji.named(style.emoji))).setStyle(ButtonStyle.Secondary)))
    } else {
        container.addTextDisplayComponents(text(sc.details))
    }

    container.addSeparatorComponents(separator())
    addBuild(container, files, sc, sc.vehicleClass, { kind: 'scenario', target: sc.id, expanded })

    // The schedule starts condensed, like the build: one line (how many days and tracks) with a show / hide button
    // beside it; shown, each run of days with its event and the tracks it can draw, then a menu to any of those tracks
    container.addSeparatorComponents(separator())
    const tracks = [...new Set(sc.schedule.flatMap(d => d.tracks.map(t => t.track)))].map(id => data.track(id)).filter(Boolean)
    const days = Math.max(...sc.schedule.flatMap(d => d.days))
    container.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(text(`${emoji.named(sc.schedule[0]?.emoji)} **Schedule** / ${days} day${days == 1 ? '' : 's'} / ${tracks.length} track${tracks.length == 1 ? '' : 's'}`))
        .setButtonAccessory(new ButtonBuilder().setCustomId(`schedule_${sc.id}_${schedule ? 'hide' : 'show'}`)
            .setEmoji(emoji.component(emoji.named(schedule ? 'chevron_up' : 'chevron_down')))
            .setStyle(ButtonStyle.Secondary)))
    if (schedule) {
        container.addTextDisplayComponents(text(sc.schedule.flatMap(d => [
            [`${emoji.named(d.emoji)} **${dayLabel(d.days)}**`, d.event == 'Race' ? null : d.event, d.mustWin && 'must win'].filter(Boolean).join(' / '),
            ...d.tracks.map(t => `-# ${INDENT}+ ${poolTrack(t, { laps: !/Eliminator/.test(d.event) })}`),  // eliminators are timed
        ]).join('\n')))
        // each track with the days it can come up on
        const on = id => dayLabel([...new Set(sc.schedule.filter(d => d.tracks.some(t => t.track == id)).flatMap(d => d.days))].sort((a, b) => a - b))
        if (tracks.length) container.addActionRowComponents(select('track', 'Go to a track', tracks.map(t => ({
            label: t.name, value: t.id, description: `${on(t.id)} · ${t.format}`.slice(0, 100), emoji: emoji.planet[t.planet] }))))
    }

    // Community times: the top 5 and the viewer's own best, as many as fit under Discord's text limit
    const used = textLength(container)
    const lines = []
    for (const t of shownTimes('scenario', sc.id)) {
        if (used + 60 + [...lines, timeLine(t, t.rank)].join('\n').length > TEXT_LIMIT) break  // 60: the heading and the count
        lines.push(timeLine(t, t.rank))
    }
    container.addSeparatorComponents(separator())
    addLeaderboard(container, 'scenario', sc.id, ['### Times', ...bountyLines('scenario', sc.id), ...(lines.length ? lines : ['-# No times yet. Be the first to submit one!']), boardCount('scenario', sc.id)].filter(Boolean).join('\n'))

    return page(container, files, [
        boardsSelect('scenario'),
        scenarioSelect(sc.id),
        recordButtons('scenario', sc.id),
    ])
}

// --- multiplayer tours ---

// A tour's boards: its final (kind 'tour', target the tour) and every race its stops draw (kind 'mprace', target the
// race: data.tourRaces). Their times can say who raced, podium or underdog, and the layout (src/submit.js tourDetails).
//
// The stops menu (mpstop, value <tour>:<planet> or <tour>:final): the Multiplayer Tour's planets in order, then its final;
// the Podracing Tour's races by the planet they're on (its first five stops are racing memories drawn from several
// planets), then its final. A planet opens its stop card (mpStopInfo), a final the tour's card (tourInfo).
const tourStops = tour => {
    const races = data.tourRaces.filter(r => r.tour == tour.id)
    const planets = tour.vehicles == 'Podracer'
        ? data.planets.map(p => p.id).filter(id => races.some(r => r.planet == id))
        : [...new Set(races.map(r => r.planet))]
    // A-Z by name (the community asked for it over most-drawn first), so a track's Reverse / Rally follow it
    return planets.map(planet => ({ planet, races: races.filter(r => r.planet == planet).sort((a, b) => a.name.localeCompare(b.name)) }))
}
// "Race 2", or "Races 1–3" for a race several stops draw
const raceNumbers = r => (n => n.length > 1 ? `Races ${n[0]}–${n.at(-1)}` : `Race ${n[0]}`)(r.stops.map(s => s.race))
const podTag = tour => tour.vehicles == 'Podracer' ? ' (podracer)' : ''
function stopSelect(current) {
    const me = viewer.id()
    return select('mpstop', 'Pick a stop or a final', data.tours.flatMap(t => [
        ...tourStops(t).map(s => {
            const mine = me ? s.races.filter(r => records.leaderboard('mprace', r.id).some(x => x.user == me)).length : null
            return {
                label: `${data.planet(s.planet).name}${podTag(t)}`, value: `${t.id}:${s.planet}`, emoji: emoji.planet[s.planet],
                description: `${t.name} · ${t.vehicles == 'Podracer' ? '' : `race ${s.races[0].stops[0].race} · `}${mine != null ? `${mine}/` : ''}${s.races.length} races`.slice(0, 100),
            }
        }),
        { label: `${data.track(t.final.track).name}: the final`, value: `${t.id}:final`, emoji: placedEmoji('tour', t.id, emoji.planet[t.final.planet]),
            description: `${t.name} · ${recordLine('tour', t.id)}`.slice(0, 100) },
    ]), current)
}
function raceSelect(races, current) {
    return select('mprace', 'Pick a race', races.map(r => ({
        label: r.name.slice(0, 100), value: r.id, emoji: placedEmoji('mprace', r.id, emoji.planet[r.planet]),
        description: recordLine('mprace', r.id).slice(0, 100),
    })), current)
}

// A race's title: the track, then its direction (the reverse icon; Rally spelled out)
const raceTitle = r => [data.track(r.track).name, r.direction?.includes('Reverse') && emoji.named('reverse'), r.direction?.includes('Rally') && 'Rally'].filter(Boolean).join(' ')
// "Loop / 2 laps / Race 1 / 17%": point-to-point routes have no laps; the chance it's the race drawn there
const raceFacts = r => {
    const track = data.track(r.track)
    const chance = r.stops.map(s => s.chance)
    return [track.format, track.format != 'Point-to-point' && laps(r.laps), raceNumbers(r),
        `${Math.min(...chance) == Math.max(...chance) ? chance[0] : `${Math.min(...chance)}–${Math.max(...chance)}`}% of draws`].filter(Boolean).join(' / ')
}
// Its layouts when it has more than the standard one, or a non-standard one only ("[mines] Mines")
const layoutLine = r => r.layouts.length > 1 || r.layouts[0] != 'Standard'
    ? r.layouts.map(l => l == 'Standard' ? l : `${emoji.named(LAYOUT_EMOJI[l.toLowerCase()])} ${l}`).join(' / ') : null

// The best podium run and the best underdog run (a record line each), so a board shows both records whichever is
// faster: "[favourite] Podium 2:09.01 Name / [underdog] Underdog 2:01.00 Name"
// (filters: one character's, one vehicle class's)
const runRecords = (kind, target, { character, vehicle } = {}) => records.RUNS.map(run => {
    const best = records.leaderboard(kind, target, { run, character, vehicle })[0]
    return best && `${emoji.named(run == 'podium' ? 'run_Favourite' : 'run_Underdog')} ${run == 'podium' ? 'Podium' : 'Underdog'} ${best.proof ? `[${boardTime(best.time)}](<${best.proof}>)` : boardTime(best.time)} ${characterMark(best)}${racerName(best.user)}`
}).filter(Boolean).join(' / ')
// A tour board's view ({ runs, character, vehicle }) as the ids carry it: run_character_vehicle, 'all' for none
const viewKey = ({ runs, character, vehicle } = {}, change = {}) => (v => [v.runs, v.character, v.vehicle].map(x => x ?? 'all').join('_'))({ runs, character, vehicle, ...change })
// Which runs the board shows (cardState runs): all, podium or underdog, as three buttons, the shown one disabled; each
// keeps the character and vehicle filters
function runsRow(kind, target, view = {}) {
    return new ActionRowBuilder().addComponents([[null, 'All runs', 'stopwatch'], ['podium', 'Podium', 'run_Favourite'], ['underdog', 'Underdog', 'run_Underdog']].map(([run, label, e]) =>
        new ButtonBuilder().setCustomId(`runs_${kind}_${target}_${viewKey(view, { runs: run })}`).setLabel(label).setEmoji(emoji.component(emoji.named(e)))
            .setStyle(ButtonStyle.Secondary).setDisabled((view.runs ?? null) == run)))
}
// The character and vehicle filter (tourfilter_<kind>_<target>_<view>, values character:<id> | vehicle:<id>, 'all' to
// clear): the characters and vehicle classes with a time on the board, so a Shade player can see only Shade runs. One
// menu for both (a card's components are limited); the board's heading says what's filtered. Null with nothing to filter.
function filterRow(kind, target, view = {}) {
    const all = records.allTimes().filter(t => t.kind == kind && t.target == target)
    const characters = [...new Set([...all.map(t => t.character), view.character].filter(Boolean))].map(id => data.racer(id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name))
    const vehicles = records.VEHICLES.filter(v => v == view.vehicle || all.some(t => t.vehicle == v))
    if (!characters.length && !vehicles.length) return null
    const count = (f, v) => new Set(all.filter(t => t[f] == v).map(t => t.user)).size
    const options = [
        ...(view.character ? [{ label: 'All characters', value: 'character:all', emoji: emoji.named('stopwatch') }] : []),
        ...characters.filter(r => r.id != view.character).map(r => ({ label: r.name, value: `character:${r.id}`, emoji: emoji.named(data.characterEmoji(r.name)), description: `${count('character', r.id)} racers` })),
        ...(view.vehicle ? [{ label: 'All vehicles', value: 'vehicle:all', emoji: emoji.named('stopwatch') }] : []),
        ...vehicles.filter(v => v != view.vehicle).map(v => (c => ({ label: c.name, value: `vehicle:${v}`, emoji: cls(c.name), description: `${count('vehicle', v)} racers` }))(data.vehicleClassById(v))),
    ]
    return select(`tourfilter_${kind}_${target}_${viewKey(view)}`, filterName(view) ? `Showing ${filterName(view)}: pick another or clear it` : 'Show one character or vehicle', options)
}
// "Shade / Skim Speeder", or null without filters
const filterName = ({ character, vehicle } = {}) => [character && data.racer(character)?.name, vehicle && data.vehicleClassById(vehicle)?.name].filter(Boolean).join(' / ') || null
// A tour board's times: the records by run, the view's times, and how they're timed
function addTourBoard(container, kind, target, view = {}, note) {
    const { runs, character, vehicle } = view
    const lines = shownTimes(kind, target, { run: runs, character, vehicle }).map(x => timeLine(x, x.rank))
    const heading = [filterName(view), runs && `${runs == 'podium' ? 'Podium' : 'Underdog'} runs`].filter(Boolean).join(' / ')
    addLeaderboard(container, kind, target, [
        ...bountyLines(kind, target),
        heading && `**${heading}**`,
        !runs && runRecords(kind, target, { character, vehicle }),
        ...(lines.length ? lines : [heading ? '-# No runs like these yet.' : '-# No times yet. Be the first to submit one!']),
        note,
        boardCount(kind, target),
    ].filter(Boolean).join('\n'))
}

// A multiplayer tour's board (/tour): its last race always runs on the same track (tours.json final), so the time
// people post from the tour's results screen is a fair leaderboard. The header has the race count and the planets in
// order (the game's "?" for the Podracing Tour's racing memories, drawn from several planets), then the final beside
// a button to its track, then the times.
function tourInfo(tourId, options = {}) {
    const view = tourFilters(options)
    const t = data.tour(tourId)
    const track = data.track(t.final.track)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(PLANET_COLORS[t.final.planet] ?? DEFAULT_COLOR)
    header(container, [
        crumbs('Multiplayer'),
        `# ${t.name}`,
        [`${vehiclesEmoji(t.vehicles)} ${t.vehicles}`, `${t.stops.length + 1} races`].join(' / '),
        [...t.stops, t.final].map(s => s.planet ? emoji.planet[s.planet] : emoji.named('unknown')).join(' / '),
    ], files.add(data.planet(t.final.planet)?.image))
    sectionWithButton(container, [
        '**Final race**',
        [t.final.conditions.join(' or '), track.format != 'Point-to-point' && laps(t.final.laps ?? track.defaultLaps)].filter(Boolean).join(' / '),
    ], [`track_${track.id}`, track.name, emoji.planet[track.planet]])

    container.addSeparatorComponents(separator())
    addTourBoard(container, 'tour', t.id, view, '-# Your time in the final race, as its results screen shows it')
    return page(container, files, [boardsSelect('tour'), stopSelect(`${t.id}:final`), recordButtons('tour', t.id), runsRow('tour', t.id, view), filterRow('tour', t.id, view)].filter(Boolean))
}

// A tour's stop: every race it can draw there (A-Z), like the community's tracker sheet: each with its facts, its podium and
// underdog records and the viewer's best, then a menu to the races' boards
function mpStopInfo(tourId, planetId) {
    const t = data.tour(tourId)
    const stop = tourStops(t).find(s => s.planet == planetId)
    if (!stop) return tourInfo(tourId)
    const planet = data.planet(planetId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(PLANET_COLORS[planetId] ?? DEFAULT_COLOR)
    const me = viewer.id()
    header(container, [
        crumbs('Multiplayer', t.name),
        `# ${planet.name}`,
        [`${vehiclesEmoji(t.vehicles)} ${t.vehicles}`, t.vehicles == 'Podracer' ? 'Racing memories' : raceNumbers(stop.races[0]), `${stop.races.length} races`].join(' / '),
        '-# Each race with how often it comes up, its podium and underdog records, and your best',
    ], files.add(planet.image))
    container.addSeparatorComponents(separator())
    const lines = stop.races.map(r => {
        const mine = me && records.leaderboard('mprace', r.id).findIndex(x => x.user == me) + 1
        const best = mine && records.leaderboard('mprace', r.id)[mine - 1]
        const layouts = layoutLine(r)
        return [`**${raceTitle(r)}** / ${raceFacts(r).split(' / ').filter(f => !/^Races? /.test(f) || t.vehicles == 'Podracer').join(' / ')}`,
            layouts && `-# ${layouts}`,
            `-# ${[runRecords('mprace', r.id) || 'No times yet', best && `you ${boardTime(best.time)} (${ordinal(mine)})`].filter(Boolean).join(' / ')}`].filter(Boolean).join('\n')
    })
    container.addTextDisplayComponents(text(trimText(lines.join('\n'))))
    return page(container, files, [boardsSelect('tour'), stopSelect(`${t.id}:${planetId}`), raceSelect(stop.races)])
}

// One race of a tour (/tour race): its facts beside a button to its track, its layouts and conditions, then its board.
// options: the view (runs: podium | underdog, character, vehicle; tourFilters)
function mpRaceInfo(raceId, options = {}) {
    const view = tourFilters(options)
    const r = data.tourRace(raceId)
    const t = data.tour(r.tour)
    const track = data.track(r.track)
    const planet = data.planet(r.planet)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(PLANET_COLORS[r.planet] ?? DEFAULT_COLOR)
    header(container, [
        crumbs('Multiplayer', t.name, planet.name),
        `# ${raceTitle(r)}`,
        `${vehiclesEmoji(t.vehicles)} ${t.vehicles}`,
    ], files.add(planet.image))
    // the race's facts, layouts and conditions beside a button to its track (like the tour card's final)
    sectionWithButton(container, [raceFacts(r), layoutLine(r), r.conditions.length ? r.conditions.join(' / ') : null],
        [`track_${track.id}`, track.name, emoji.planet[track.planet]])
    container.addSeparatorComponents(separator())
    addTourBoard(container, 'mprace', r.id, view, '-# Your time in this race, as its results screen shows it')
    const stop = tourStops(t).find(s => s.planet == r.planet)
    return page(container, files, [boardsSelect('tour'), stopSelect(`${t.id}:${r.planet}`), raceSelect(stop.races, r.id), recordButtons('mprace', r.id), runsRow('mprace', r.id, view), filterRow('mprace', r.id, view)].filter(Boolean))
}

// --- full-game speedruns ---

function fullGameSelect(current) {
    return select('fullgame', 'Pick a category', data.fullGame.map(c => ({
        label: c.name, value: c.id, description: recordLine('fullgame', c.id), emoji: placedEmoji('fullgame', c.id, emoji.named('src')),
    })), current)
}

// A speedrun.com full-game category's board (/fullgame): real-time runs, each with the difficulty it was run on. Verified
// runs come in from src (src/speedrun.js); Submit is for runs not there yet.
function fullGameInfo(id) {
    const c = data.fullGameCategory(id)
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Speedruns', 'Full game'), `# ${c.name}`, `*${c.description}*`, '-# Real time; each run with the difficulty it was on'])
    container.addSeparatorComponents(separator())
    const lines = shownTimes('fullgame', id).map(t => timeLine(t, t.rank))
    addLeaderboard(container, 'fullgame', id, [...bountyLines('fullgame', id), ...(lines.length ? lines : ['-# No runs yet. Be the first to submit one!']), boardCount('fullgame', id)].filter(Boolean).join('\n'))
    return page(container, new Files(), [boardsSelect('fullgame'), fullGameSelect(id), recordButtons('fullgame', id)])
}

// --- credits ---

// "Credits 12,345 / [Hutt] The Hutt" (with when a new backer starts counting)
function creditsLine(user) {
    const rec = credits.backerRecord(user), b = rec && credits.BACKERS[rec.backer]
    const counts = rec && rec.since + 24 * 60 * 60 * 1000
    return `${emoji.named('credits')} **${credits.balance(user).toLocaleString('en-US')}**${b ? ` / ${emoji.named(b.emoji)} ${b.name}${counts > Date.now() ? ` (counts <t:${Math.floor(counts / 1000)}:R>)` : ''}` : ''}`
}

// The board a ledger entry is about ('arcade:<id>', 'scenario:<id>', 'tour:<id>', 'aggregate:<main | category>'), if any: runs and
// bounty wins carry it, bounty postings and expiries through their bounty, ratings in their ref (rate:<kind>:<target>)
const ledgerBoard = e => e.board
    ?? (e.ref?.startsWith('rate:') ? e.ref.slice(5) : null)
    ?? (b => b && `${b.kind}:${b.target}`)(e.reason?.startsWith('bounty') && credits.bounty(e.ref))

// A racer's last 25 ledger entries as a menu: the amount and the board, then what it was for and how long ago; picking
// one opens its board (ledger_<racer>, values <board | ->:<n>)
function ledgerSelect(userId) {
    const recent = credits.history(userId).slice(0, 25)
    if (!recent.length) return null
    return select(`ledger_${userId}`, 'Recent transactions', recent.map((e, i) => {
        const board = ledgerBoard(e)
        const [kind, target] = board ? [board.slice(0, board.indexOf(':')), board.slice(board.indexOf(':') + 1)] : []
        const item = kind == 'arcade' ? data.event(target) : kind == 'scenario' ? data.scenario(target) : null
        const name = board && credits.boardName(kind, target)
        // a run's lines, without the board's name the label already gives ("first time on Salt Mines" -> "first time")
        const what = e.reason == 'run' ? (e.lines ?? []).filter(l => l.amount > 0).map(l => l.label.replace(` on ${name}`, '')).join(', ') || 'run' : e.reason
        return {
            label: `${e.amount > 0 ? '+' : e.amount < 0 ? '−' : ''}${Math.abs(e.amount).toLocaleString('en-US')}${name ? ` ${name}` : ''}`.slice(0, 100),
            value: `${board ?? '-'}:${i}`,
            description: [ago(e.date), what].filter(Boolean).join(' · ').slice(0, 100),
            emoji: e.reason?.startsWith('bounty') ? emoji.named('bounty') : item?.planet ? emoji.planet[item.planet] : emoji.named('credits'),
        }
    }))
}

// A racer's credits: balance and backer, with their recent transactions in a menu. racer: { id, name, avatar }
function creditsCard(racer) {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Credits'), `# ${racer.name}`, creditsLine(racer.id)], racer.avatar)
    const ledger = ledgerSelect(racer.id)
    if (!ledger) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text('-# No credits yet. Save runs to earn them: personal bests, medals, bops, podiums; video proof pays the most.'))
    }
    return page(container, new Files(), [ledger].filter(Boolean))
}

// The richest racers, and the backer standings (credits earned by each side)
function creditsTop() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Credits'), '## Leaderboard'])
    const top = credits.balances().filter(b => b.amount > 0).slice(0, 10)
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(top.length ? top.map((b, i) => {
        const rec = credits.backerRecord(b.user)
        return `${place(i + 1)} ${emoji.named('credits')} **${b.amount.toLocaleString('en-US')}** ${racerName(b.user)}${rec ? ` ${emoji.named(credits.BACKERS[rec.backer].emoji)}` : ''}`
    }).join('\n') : '-# No one has credits yet.'))
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(['### Backers', ...credits.standings().map(s =>
        `${emoji.named(credits.BACKERS[s.backer].emoji)} **${credits.BACKERS[s.backer].name}** ${emoji.named('credits')} ${s.amount.toLocaleString('en-US')} earned`)].join('\n')))
    return page(container, new Files(), [])
}

// --- timesheets ---

// A racer's arcade results: per event their best time, its place on the board and the best medal it beats
function arcadeResults(userId) {
    return Object.fromEntries(data.events.map(e => {
        const rank = records.leaderboard('arcade', e.id).findIndex(t => t.user == userId) + 1
        if (!rank) return [e.id, null]
        const time = records.leaderboard('arcade', e.id)[rank - 1].time
        return [e.id, { time, rank, medal: ['gold', 'silver', 'bronze'].find(m => time <= e.medals[m].seconds) ?? null }]
    }))
}

// Head to head against a rival on some events: where both have a time, how many each is faster on, and the gap summed
const headToHead = (events, mine, theirs) => {
    const shared = events.filter(e => mine[e.id] && theirs[e.id])
    const wins = shared.filter(e => mine[e.id].time < theirs[e.id].time).length, losses = shared.filter(e => mine[e.id].time > theirs[e.id].time).length
    return { shared: shared.length, wins, losses, gap: shared.reduce((n, e) => n + mine[e.id].time - theirs[e.id].time, 0) }
}
// "you lead 7–5 on 12 shared events / 3.42 faster in total" ("leads" on someone else's)
const rivalSummary = (h, own) => !h.shared ? 'No events in common yet'
    : `${h.wins > h.losses ? (own ? 'You lead' : 'Leads') : h.wins < h.losses ? (own ? 'You trail' : 'Trails') : 'Level at'} **${h.wins}–${h.losses}** on ${h.shared} shared event${h.shared == 1 ? '' : 's'} / ${formatTime(Math.abs(h.gap))} ${h.gap <= 0 ? 'faster' : 'slower'} in total`

// --- racer styles ---

// Imported text marks the game's inline keyword icons as {emoji:name}
const face = name => emoji.named(data.characterEmoji(name))
const emojify = s => (s ?? '').replace(/\{emoji:(\w+)\}/g, (_, name) => emoji.named(name))

function styleSelect(current) {
    return select('style', 'Pick a racer style',
        data.styles.map(s => ({ label: s.name, value: s.id, description: s.description.slice(0, 100), emoji: emoji.named(s.emoji) })), current)
}

function styleInfo(styleId) {
    const st = data.style(styleId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)

    header(container, [
        crumbs('Racer Styles'),
        `# ${st.name}`,
        `*${st.description}*`,
        st.abilities.length && st.abilities.map(a => `${emoji.named(a.emoji)} ${a.name}`).join('   '),
    ].filter(Boolean), files.add(st.icon))

    // Each rank adds traits; its unlock goal last
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(st.ranks.flatMap(r => [
        `### Level ${r.rank}`,
        ...r.traits.map(t => `-# ${emoji.named(t.emoji)} **${t.name}**: ${emojify(t.description)}`),
        unlockLine(r.unlock),
    ]).filter(Boolean).join('\n')))

    // Who races it: its owner (in the campaign, multiplayer and the scenario named after them), then any podracer
    // pilot who borrows it, with the mode they use it in. Their cards link the scenario.
    const users = data.racers.flatMap(r => r.styles.filter(s => s.style.name == st.name).map(s => ({ r, modes: r.styles.length > 1 ? s.modes : [] })))
        .sort((a, b) => a.modes.length - b.modes.length)
    if (users.length) {
        container.addTextDisplayComponents(text(['### Characters',
            ...users.map(({ r, modes }) => `-# ${face(r.name)} **${r.name}**${modes.length ? ` (${modes.join(' / ')})` : ''}`)].join('\n')))
    }

    const rows = [styleSelect(st.id)]
    if (abilitiesOf(st).length) rows.push(abilitySelect(abilitiesOf(st), 'Starting abilities'))
    if (users.length) rows.push(buttons(...users.slice(0, 5).map(({ r }) => [`character_${r.id}`, r.name, face(r.name)])))
    return page(container, files, rows)
}

// --- parts ---

// Rarity as the game's pips, tinted per rarity: 4 slots drawn as two paired-pip emojis, pp<C|R|E|L><lit in the pair>
// or pp0 for an empty pair (see rarity_pips in tools/import_swgr.py)
const rarityPips = p => [Math.min(2, p.pips), Math.max(0, Math.min(2, p.pips - 2))]
    .map(k => emoji.named(k ? `pp${p.rarity[0]}${k}` : 'pp0')).join('')
const rarityText = p => p.pips ? `${rarityPips(p)} ${p.rarity}` : p.rarity

// A menu of parts (a build's, or a family's)
function partSelect(parts, current, placeholder = 'Look up a part') {
    return select('part', placeholder,
        parts.map(p => ({ label: p.name, value: p.id, description: p.description.slice(0, 100), emoji: emoji.named(p.emoji) })), current)
}

// The part card doubles as the parts finder: every card carries a keyword filter (multi-select) and the list of
// parts that mention all chosen keywords (25 to a page). Changing the filter or the page only refreshes those menus
// and leaves the current part on show; picking a part opens its card with the same filter.
//
// The state travels in component ids, so nothing is stored: the keyword selection is a base-36 bitmask of keyword
// ids ("0" = none), and the current part / list page ride along where needed:
//   parts_filter_<partId|->            keyword multi-select (list goes back to page 1)
//   parts_page_<partId|->_<mask>_<n>   list page buttons
//   part_pick_<mask>                   the list (value = part id)
//   part_<partId>_<mask>               tier buttons
const PARTS_PER_PAGE = 25
const keywordMask = ids => ids.reduce((m, id) => m | (1 << id), 0).toString(36)
const parseKeywordMask = code => {
    const m = parseInt(code || '0', 36) || 0
    return data.partKeywords.map(k => k.id).filter(id => m & (1 << id))
}

// The part list's entries: a family's tiers that share the same keywords become one entry ("Ramjet Cooling", or
// "Reconstituted Fuel I–II" when a later tier's keywords differ); the card's tier buttons switch between them.
const tierOf = p => p.name.match(/\s([IVX]+)$/)?.[1]
function partEntries(matches) {
    const entries = new Map()
    for (const p of matches) {
        const key = data.familyOf(p)[0].id + '|' + [...p.keywords].sort().join('+')
        if (!entries.has(key)) entries.set(key, [])
        entries.get(key).push(p)
    }
    return [...entries.values()].map(tiers => {
        const family = data.familyOf(tiers[0])
        const whole = tiers.length == family.length
        const base = tiers[0].name.replace(/\s+[IVX]+$/, '')
        return {
            tiers,
            label: tiers.length == 1 ? tiers[0].name : whole ? base : `${base} ${tierOf(tiers[0])}–${tierOf(tiers[tiers.length - 1])}`,
            description: tiers.length == 1 ? tiers[0].description : `${tiers.length} tiers · ${tiers[0].rarity}–${tiers[tiers.length - 1].rarity}`,
        }
    })
}

function partsMenus(current, keywordIds, pageNumber) {
    const mask = keywordMask(keywordIds)
    const matches = data.partsWithKeywords(keywordIds)
    const entries = partEntries(matches)
    const pages = Math.max(1, Math.ceil(entries.length / PARTS_PER_PAGE))
    // Without an explicit page, show the page holding the current part
    const at = current ? entries.findIndex(e => e.tiers.some(t => t.id == current.id)) : -1
    const pageIndex = Math.min(Math.max(1, pageNumber ?? (at >= 0 ? Math.floor(at / PARTS_PER_PAGE) + 1 : 1)), pages)
    const shown = entries.slice((pageIndex - 1) * PARTS_PER_PAGE, pageIndex * PARTS_PER_PAGE)

    const rows = [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(`parts_filter_${current?.id ?? '-'}`)
        .setPlaceholder('Filter parts by keywords')
        .setMinValues(0)
        .setMaxValues(Math.min(25, data.partKeywords.length))
        .addOptions(data.partKeywords.slice(0, 25).map(k => ({
            label: k.name,
            value: String(k.id),
            description: `${k.count} parts`,
            emoji: emoji.component(k.emoji ? emoji.named(k.emoji) : null) ?? (k.name == 'Faulty' ? { name: '⚠️' } : undefined),
            default: keywordIds.includes(k.id),
        }))))]
    const count = `${matches.length} part${matches.length == 1 ? '' : 's'}`
    if (shown.length) {
        rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`part_pick_${mask}`)
            .setPlaceholder(keywordIds.length ? `${count} match` : `Pick a part (${count})`)
            // An entry opens its first tier, or stays on the current part when it's one of the entry's tiers
            .addOptions(shown.map(e => {
                const here = e.tiers.find(t => t.id == current?.id)
                return {
                    label: e.label.slice(0, 100), value: (here ?? e.tiers[0]).id, description: e.description.slice(0, 100),
                    emoji: emoji.component(emoji.named(e.tiers[0].emoji)), default: !!here,
                }
            }))))
    }
    if (pages > 1) {
        const id = current?.id ?? '-'
        rows.push(new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`parts_page_${id}_${mask}_${pageIndex - 1}`).setLabel('◀').setStyle(ButtonStyle.Secondary).setDisabled(pageIndex == 1),
            new ButtonBuilder().setCustomId('parts_pagenumber').setLabel(`${pageIndex} of ${pages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
            new ButtonBuilder().setCustomId(`parts_page_${id}_${mask}_${pageIndex + 1}`).setLabel('▶').setStyle(ButtonStyle.Secondary).setDisabled(pageIndex == pages),
        ))
    }
    return { rows, matches }
}

// partId null = the starting card (/part with no name): just the finder
function partInfo(partId, keywordIds = [], pageNumber = null) {
    const p = partId ? data.part(partId) : null
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const menus = partsMenus(p, keywordIds, pageNumber)

    if (!p) {
        const chosen = keywordIds.map(id => data.partKeywords[id])
        header(container, [
            crumbs('Parts'),
            '## Find a part',
            chosen.length
                ? `${menus.matches.length} part${menus.matches.length == 1 ? '' : 's'} with ${chosen.map(k => `${k.emoji ? emoji.named(k.emoji) + ' ' : ''}**${k.name}**`).join(' + ')}. Pick one below.`
                : `${menus.matches.length} parts. Filter by keywords, then pick one.`,
        ])
        return page(container, files, menus.rows)
    }

    header(container, [
        crumbs('Parts', p.category),
        `# ${p.name}`,
        partText(p),
        [rarityText(p), p.credits && `${emoji.credits} ${p.credits.toLocaleString('en-US')}`].filter(Boolean).join(' / '),
        unlockLine(p.unlock),
    ].filter(Boolean), files.add(p.icon))

    const family = p.family.map(data.part).filter(Boolean)
    const events = p.usedIn.events.map(data.event)
    const scenarios = p.usedIn.scenarios.map(data.scenario)
    const mask = keywordMask(keywordIds)
    // Each section's controls sit right under it: the tier buttons under Family, the Used in menu under the
    // arcade events / scenarios. The finder menus (filter, part list, pages) stay at the bottom.
    if (family.length > 1) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(['### Family', ...family.map(f => `-# ${emoji.named(f.emoji)} ${f.id == p.id ? `**${f.name}**` : f.name}: ${partText(f)}`)].join('\n')))
        // Tiers as buttons (a family has at most 4): the numeral, with the current tier highlighted and disabled
        container.addActionRowComponents(new ActionRowBuilder().addComponents(family.map(f =>
            new ButtonBuilder()
                .setCustomId(`part_${f.id}_${mask}`)
                .setLabel(f.name.match(/[IVX]+$/)?.[0] ?? f.name)
                .setEmoji(emoji.component(emoji.named(f.emoji)))
                .setStyle(f.id == p.id ? ButtonStyle.Primary : ButtonStyle.Secondary)
                .setDisabled(f.id == p.id))))
    }
    if (events.length || scenarios.length) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text([
            ...(events.length ? ['### Arcade', ...events.map(e => `-# ${cls(e.vehicleClass)} **${e.name}** · ${e.vehicle}`)] : []),
            ...(scenarios.length ? ['### Scenarios', ...scenarios.map(sc => `-# ${cls(sc.vehicleClass)} **${sc.name}** (${sc.tier})`)] : []),
        ].join('\n')))
        // One menu for both (values are /search ids: "event:x", "scenario:y")
        container.addActionRowComponents(select('goto', 'Used in…', [
            ...events.map(e => ({ label: e.name, value: `event:${e.id}`, description: `Arcade · ${e.vehicle}`, emoji: emoji.vehicle[e.vehicleClass] })),
            ...scenarios.map(sc => ({ label: sc.name, value: `scenario:${sc.id}`, description: `Scenario · ${sc.tier}`, emoji: emoji.vehicle[sc.vehicleClass] })),
        ].slice(0, 25)))
    }

    // A divider keeps the finder (filter, part list, pages) apart from the card's own controls above it
    container.addSeparatorComponents(separator())
    return page(container, files, menus.rows)
}

// --- abilities ---

const ROMAN = ['', 'I', 'II', 'III', 'IV']
// Ability text: bold keywords with icons; values the game data doesn't have ({?duration}) show as ?
const abilityText = a => (a.rich ?? a.description)
    .replace(/\{\?\w+\}/g, '**?**')
    .replace(/\{emoji:(\w+)\}/g, (_, name) => emoji.named(name))

// Preflight inputs as the game's button glyphs (the importer's emoji per input), falling back to the button's name
const inputs = (seq, glyphs = []) => seq.split(' ').map((b, i) => glyphs[i] ? emoji.named(glyphs[i]) : `\`${b}\``).join(' ')
// The preflight reward, keeping only the parts written for people (the rest are raw tuning values)
function preflightReward(reward) {
    return reward.split(';').map(s => s.trim()).map(s =>
        s == 'first cooldown x0.5' ? 'first reload takes half the time'
            : /^(starts ready|first use improved)/.test(s) ? s
            : null).filter(Boolean).join(', ')
}

function abilityFamilySelect(current) {
    return select('ability_family', 'Pick an ability family',
        data.abilityFamilies.map(f => ({
            label: f.name, value: f.id, emoji: emoji.named(f.emoji),
            description: data.abilitiesInFamily(f.id).map(a => a.name).join(', ').slice(0, 100),
        })), current)
}

// A menu of abilities (a build's or a style's); value = ability id
function abilitySelect(list, placeholder = 'Look up an ability') {
    return select('ability', placeholder, list.map(a => ({
        label: a.name, value: a.id, description: a.description.slice(0, 100), emoji: emoji.named(a.emoji),
    })))
}

function abilitiesOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Abilities'), '## Abilities', `${data.abilities.length} abilities in ${data.abilityFamilies.length} families.`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.abilityFamilies.map(f =>
        `${emoji.named(f.emoji)} **${f.name}** · ${data.abilitiesInFamily(f.id).filter(a => a.id != data.abilitiesInFamily(f.id)[0].id).map(a => a.name).join(', ')}`).join('\n')))
    return page(container, new Files(), [abilityFamilySelect()])
}

function abilityInfo(abilityId) {
    const a = data.ability(abilityId)
    const family = data.abilitiesInFamily(a.family)
    const familyName = data.abilityFamilies.find(f => f.id == a.family)?.name ?? a.family
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)

    header(container, [
        crumbs('Abilities', familyName),
        `# ${a.name}`,
        abilityText(a),
        [a.tier && `Tier ${ROMAN[a.tier]}`, a.cooldown != null && `${a.cooldown}s reload`,
            a.energy != null && `${emoji.named('kw_Battery')} ${a.energy} Energy`,
            a.credits && `${emoji.credits} ${a.credits.toLocaleString('en-US')}`].filter(Boolean).join(' / '),
        unlockLine(a.unlock),
    ], files.add(a.icon))

    // The family by tier, this ability's place in it, and a button for each member
    container.addSeparatorComponents(separator())
    const tiers = [...new Set(family.map(f => f.tier))].sort()
    const names = ids => ids.map(id => `**${data.ability(id).name}**`).join(' or ')
    container.addTextDisplayComponents(text([
        '### Upgrades',
        ...tiers.map(t => `-# Tier ${ROMAN[t]}: ${family.filter(f => f.tier == t).map(f => `${emoji.named(f.emoji)} ${f.id == a.id ? `**${f.name}**` : f.name}`).join(' · ')}`),
        a.upgradesFrom.length && `-# Upgrades from ${names(a.upgradesFrom)}`,
        a.upgradesTo.length && `-# Upgrades into ${names(a.upgradesTo)}`,
    ].filter(Boolean).join('\n')))
    // A button per member while they fit in one row (5), otherwise a menu
    container.addActionRowComponents(family.length > 5
        ? select('ability', 'Pick an ability in this family', family.map(f => ({
            label: f.name, value: f.id, description: `Tier ${ROMAN[f.tier]}`, emoji: emoji.named(f.emoji),
        })), a.id)
        : new ActionRowBuilder().addComponents(family.map(f =>
            new ButtonBuilder()
                .setCustomId(`ability_${f.id}`)
                .setLabel(f.name)
                .setStyle(f.id == a.id ? ButtonStyle.Primary : ButtonStyle.Secondary)
                .setDisabled(f.id == a.id))))

    if (a.preflight) {
        const reward = preflightReward(a.preflight.reward)
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text([
            '### Preflight check',
            inputs(a.preflight.pad, a.preflight.inputs?.playstation),
            inputs(a.preflight.pad, a.preflight.inputs?.xbox),
            inputs(a.preflight.keyboard, a.preflight.inputs?.keyboard),
            reward && `-# Completing it: ${reward}`,
        ].filter(Boolean).join('\n')))
    }

    const used = [
        ...a.usedIn.events.map(data.event).map(e => ({ label: e.name, value: `event:${e.id}`, description: `Arcade · ${e.vehicle}`, emoji: emoji.vehicle[e.vehicleClass] })),
        ...a.usedIn.scenarios.map(data.scenario).map(sc => ({ label: sc.name, value: `scenario:${sc.id}`, description: `Scenario · ${sc.tier}`, emoji: emoji.vehicle[sc.vehicleClass] })),
        ...a.usedIn.styles.map(data.style).map(st => ({ label: st.name, value: `style:${st.id}`, description: 'Racer style (starting ability)', emoji: emoji.named(st.emoji) })),
    ]
    if (used.length) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(['### Used in', ...used.map(u => `-# ${u.emoji ?? ''} **${u.label}** · ${u.description}`)].join('\n')))
        container.addActionRowComponents(select('goto', 'Used in…', used.slice(0, 25)))
    }
    if (/\{\?\w+\}/.test(a.rich ?? '')) container.addTextDisplayComponents(text("-# ? = a value the game files don't include"))

    container.addSeparatorComponents(separator())
    return page(container, files, [abilityFamilySelect(a.family)])
}

// --- vehicles ---

// Class > vehicle menus, broadest first
function vehicleClassSelect(current) {
    return select('vehicle_class', 'Pick a vehicle class', data.classes.map(c => ({
        label: c.name, value: c.id, emoji: emoji.vehicle[c.name],
        description: `${data.vehiclesInClass(c.name).length} vehicles / Advanced: ${c.advanced}`,
    })), current)
}
function vehicleSelect(className, current) {
    return select('vehicle', `Pick a ${className.toLowerCase()}`, data.vehiclesInClass(className).map(v => ({
        label: v.name, value: v.id, emoji: emoji.vehicle[v.class],
        description: (v.manufacturer ?? (v.pilot && `${v.pilot}'s podracer`) ?? v.class).slice(0, 100),
    })), current)
}
const vehicleLine = v => `-# **${v.name}**${v.manufacturer ? ` / ${v.manufacturer}` : v.pilot ? ` / ${v.pilot}` : ''}`

function vehiclesOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Vehicles'), '# Vehicles', `${data.vehicles.length} vehicles in ${data.classes.length} classes. A speeder's model is cosmetic: its stats come from the build.`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.classes.map(c =>
        `${emoji.vehicle[c.name]} **${c.name}** / ${data.vehiclesInClass(c.name).length} vehicles / ${emoji.named('stat_Advanced')} ${c.advanced}`).join('\n')))
    return page(container, new Files(), [vehicleClassSelect()])
}

function vehicleClassInfo(classId) {
    const c = data.vehicleClassById(classId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [
        crumbs('Vehicles'),
        `# ${emoji.vehicle[c.name]} ${c.name}`,
        `*${emojify(c.description).split('\n\n')[0]}*`,
        `${emoji.named('stat_Advanced')} Advanced stat: **${c.advanced}**`,
    ], files.add(c.gif))

    if (c.traits.length) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(['### Traits', ...c.traits.map(t => `-# **${t.name}**: ${emojify(t.description)}`)].join('\n')))
    }
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text([`### Vehicles`, ...data.vehiclesInClass(c.name).map(vehicleLine)].join('\n')))
    return page(container, files, [vehicleClassSelect(c.id), vehicleSelect(c.name)])
}

function vehicleInfo(vehicleId) {
    const v = data.vehicle(vehicleId)
    const c = data.classes.find(x => x.name == v.class)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const kp = n => `${emoji.named('KitPoints')} ${n} Kit Points`

    header(container, [
        crumbs('Vehicles', v.class),
        `# ${v.name}`,
        v.description && `*${v.description}*`,
        [v.manufacturer, v.pilot && `${v.pilot}'s podracer`, v.kitPoints && kp(v.kitPoints)].filter(Boolean).join(' / '),
        unlockLine(v.unlock),
    ], files.add(v.image))

    if (v.parts.length) {
        const costs = [...new Set(v.parts.map(p => p.cost).filter(Boolean))]
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text([
            '### Parts',
            `-# ${v.parts.map(p => p.slot).join(' / ')}`,
            `-# ${costs.length == 1 ? `${kp(costs[0])} each` : 'Included with the vehicle'} / they fit any ${v.class.toLowerCase()}, so models can be mixed`,
        ].join('\n')))
    }

    const events = v.events.map(data.event)
    const racers = v.racers.filter(r => r != v.pilot)
    if (racers.length || events.length) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text([
            ...(racers.length ? ['### Raced by', `-# ${racers.map(r => `${face(r)} ${r}`).join(' / ')}`] : []),
            ...(events.length ? ['### Arcade', ...events.map(e => `-# ${emoji.planet[e.planet]} **${e.name}** / ${data.track(e.track).name}`)] : []),
        ].join('\n')))
    }

    const rows = [vehicleClassSelect(c.id), vehicleSelect(v.class, v.id)]
    const related = [
        ...racers.map(name => data.rivals.find(r => r.name == name)).filter(Boolean).map(r => ({ label: r.name, value: `rival:${r.id}`, description: 'Rival' })),
        ...events.map(e => ({ label: e.name, value: `event:${e.id}`, description: `Arcade / ${data.track(e.track).name}`, emoji: emoji.vehicle[e.vehicleClass] })),
    ]
    if (related.length) rows.push(select('goto', 'Rivals and arcade events with it', related))
    // the garage (src/swgr/garage.js), for the classes with preview passes
    if (garage.canCustomise(v.id)) rows.push(buttons([`cust_open_${v.id}`, 'Customize', emoji.named(v.emoji) || emoji.vehicle[v.class]]))
    return page(container, files, rows)
}

// --- favors ---

function favorSelect(current) {
    return select('favor', 'Pick a favor', data.favors.map(f => ({
        label: f.name, value: f.id, emoji: emoji.named(f.emoji),
        description: `${f.character} / ${f.ranks[0].description}`.slice(0, 100),
    })), current)
}

function favorsOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Favors'), '# Favors', `${data.favors.length} favors, each with three ranks. Equip them before a tour; a rank unlocks by completing planets with the one before it equipped.`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.favors.map(f => `${emoji.named(f.emoji)} **${f.name}** / ${face(f.character)} ${f.character}`).join('\n')))
    return page(container, new Files(), [favorSelect()])
}

function favorInfo(favorId) {
    const f = data.favor(favorId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [
        crumbs('Favors', f.character),
        `# ${f.name}`,
        emojify(f.ranks[0].rich),
        unlockLine(f.ranks[0].unlock),
    ], files.add(f.icon))

    // Rank I is the header; later ranks show what they change and how they unlock
    if (f.ranks.length > 1) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(f.ranks.slice(1).flatMap(r => [
            `### Rank ${ROMAN[r.rank]}`,
            emojify(r.rich),
            unlockLine(r.unlock),
        ]).filter(Boolean).join('\n')))
    }
    const rival = data.rivals.find(r => r.favor == f.id)
    const backer = data.sponsors.find(s => s.favor == f.id)
    const about = rival ? [`rival_${rival.id}`, `About ${rival.name}`] : backer ? [`backer_${backer.id}`, `About ${backer.name}`] : null
    return page(container, files, [favorSelect(f.id), ...(about ? [buttons(about)] : [])])
}

// --- rivals ---

function rivalSelect(current) {
    return select('rival', 'Pick a rival', data.rivals.map(r => ({
        label: r.name, value: r.id, emoji: face(r.name),
        description: r.champion ? 'Galactic League Champion' : `Favor: ${r.favor ? data.favor(r.favor).name : 'none'}`,
    })), current)
}

function rivalsOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Rivals'), '# Rivals',
        `${data.rivals.filter(r => !r.champion).length} rivals to challenge to Head-to-Head races over the campaign, and the champion, Kestar Bool.`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.rivals.map(r =>
        `${face(r.name)} **${r.name}** / ${r.vehicles.map(id => data.vehicle(id)).map(v => `${emoji.vehicle[v.class]} ${v.name}`).join(', ')}`).join('\n')))
    return page(container, new Files(), [rivalSelect()])
}

function rivalInfo(rivalId) {
    const r = data.rival(rivalId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const vehicles = r.vehicles.map(data.vehicle)
    header(container, [
        crumbs('Rivals', ...(r.champion ? ['Champion'] : [])),
        `# ${r.name}`,
        r.bio && `*${r.bio}*`,
        vehicles.map(v => `${emoji.vehicle[v.class]} ${v.name}`).join(' / '),
        r.afterTour2 && '-# Only appears once Tour 2 is done',
    ], files.add(r.holo))

    if (r.headToHead.length) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(['### Head-to-Head', '-# Raced on one of these, 2 laps:',
            ...r.headToHead.map(h => {
                const t = h.track && data.track(h.track)
                return `-# ${t ? emoji.planet[t.planet] : ''} **${h.name}**${h.reverse ? ` ${emoji.named('reverse')}` : ''} / ${h.condition}`
            })].join('\n')))
    }

    const favor = r.favor && data.favor(r.favor)
    if (favor || r.livery) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(['### Unlocks',
            ...(favor ? [`${emoji.named(favor.emoji)} **${favor.name}** favor: ${emojify(favor.ranks[0].rich)}`, unlockLine(favor.ranks[0].unlock)] : []),
            ...(r.livery ? [`${emoji.named(r.livery.emoji)} **${r.livery.name}** livery palette`, unlockLine(r.livery.unlock)] : []),
        ].filter(Boolean).join('\n')))
    }

    const related = [
        favor && { label: favor.name, value: `favor:${favor.id}`, description: 'Favor', emoji: emoji.named(favor.emoji) },
        r.scenario && { label: data.scenario(r.scenario).name, value: `scenario:${r.scenario}`, description: `Scenario / ${data.scenario(r.scenario).tier}`, emoji: emoji.vehicle[data.scenario(r.scenario).vehicleClass] },
        ...vehicles.map(v => ({ label: v.name, value: `vehicle:${v.id}`, description: `Vehicle / ${v.class}`, emoji: emoji.vehicle[v.class] })),
        ...[...new Set(r.headToHead.map(h => h.track).filter(Boolean))].map(id => data.track(id)).map(t => ({ label: t.name, value: `track:${t.id}`, description: 'Head-to-Head track', emoji: emoji.planet[t.planet] })),
    ].filter(Boolean)
    return page(container, files, [rivalSelect(r.id), ...(related.length ? [select('goto', 'Their favor, scenario, vehicles and tracks', related)] : [])])
}

// --- characters ---

// A racer's styles as "Redliner", or "BT310 Quadra, Afterburner" for the pilots whose podracing modes differ
const racerStyles = r => r.styles.map(s => s.style.name).join(', ')
const styleName = st => [emoji.named(st.emoji), st.name].filter(Boolean).join(' ')

function characterSelect(current) {
    return select('character', 'Pick a character', data.racers.map(r => ({
        label: r.name, value: r.id, emoji: face(r.name), description: racerStyles(r).slice(0, 100),
    })), current)
}

function charactersOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const pilots = data.racers.filter(r => r.styles.some(s => s.modes.includes('Quick Podrace')))
    header(container, [crumbs('Characters'), '# Characters',
        `${data.racers.length - pilots.length} racers to pick in Quick Race and ${pilots.length} podracer pilots in Quick Podrace, each with their own racer style and build.`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.racers.map(r =>
        `${face(r.name)} **${r.name}** / ${r.styles.map(s => styleName(s.style)).join(', ')} / ${r.vehicles.map(v => emoji.vehicle[v.vehicleClass]).join('')}`).join('\n')))
    return page(container, new Files(), [characterSelect()])
}

// Text with a button to another card beside it (like an arcade event's track button); plain text without one.
// button: [customId, label, emoji]
function sectionWithButton(container, lines, button) {
    const content = lines.filter(Boolean).join('\n')
    if (!button) return container.addTextDisplayComponents(text(content))
    const [customId, label, e] = button
    container.addSectionComponents(new SectionBuilder()
        .addTextDisplayComponents(text(content))
        .setButtonAccessory(new ButtonBuilder().setCustomId(customId).setLabel(label.slice(0, 80)).setEmoji(emoji.component(e)).setStyle(ButtonStyle.Secondary)))
}

// A character's card: their racer style (with its build), favor and speeder, each under its own name. The style's
// modes are named only when they differ between modes (the podracer pilots: their pod in Quick Podrace, a racer
// style in Podracing Tour). Of the rivalry, only an Act III rival's gate is worth saying.
function characterInfo(racerId) {
    const r = data.racer(racerId)
    const rival = r.rival && data.rival(r.rival)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [
        crumbs('Characters'),
        `# ${r.name}`,
        r.bio && `*${r.bio}*`,
        rival?.afterTour2 && `-# ${emoji.named('rival')} A rival from Act III`,
        unlockLine(r.unlock),
    ], files.add(r.portrait))
    // The scenario named after them: its tagline and tier beside a button to it
    const scenario = data.scenarios.find(sc => sc.name == r.name)
    if (scenario) {
        sectionWithButton(container, [`*${scenario.tagline}*`, `-# ${scenario.tier} scenario`],
            [`scenario_${scenario.id}`, 'Scenario', emoji.vehicle[scenario.vehicleClass]])
    }

    // Their speeders sit in the section whose build they race with (the speed is that build's on the class);
    // ones no build covers (Sebulba's skimmer, a pilot's spare pod) join the first section with a build
    const buildClasses = new Set(r.styles.flatMap(s => s.build?.speeds.map(x => x.vehicleClass) ?? []))
    const firstBuild = r.styles.find(s => s.build)
    const speedersOf = s => r.vehicles.filter(v => s.build?.speeds.some(x => x.vehicleClass == v.vehicleClass) || (s == firstBuild && !buildClasses.has(v.vehicleClass)))
    // A speeder: its speed and customisation beside a button to the model's card (like an arcade event's track
    // button). The customisation follows the garage's tabs, Livery / Color / Patina; their options are unlabelled
    // there, so they show as their emojis (a podracer only has its colours). A pod the style's own button already
    // opens is named in the text instead (a message can't have two buttons with the same id).
    const addSpeeder = (v, build, linked) => {
        const vehicle = data.vehicle(v.vehicle)
        const pattern = v.pattern && data.pattern(v.pattern), palette = v.palette && data.palette(v.palette), patina = v.patina && data.patina(v.patina)
        const speed = build?.speeds.find(x => x.vehicleClass == v.vehicleClass)
        const pod = v.vehicleClass == 'Podracer'
        const line = [linked ? `${cls(v.vehicleClass)} **${vehicle.name}**` : cls(v.vehicleClass), speed && `${emoji.named(speed.emoji)} ${speed.value} km/h`,
            !pod && pattern?.emoji && `Livery ${emoji.named(pattern.emoji)}`, palette && `Color ${emoji.named(palette.emoji)}`,
            !pod && patina?.emoji && `Patina ${emoji.named(patina.emoji)}`].filter(Boolean).join(' / ')
        // the button carries the model's manufacturer badge, as the garage's model tiles do (a pod has none)
        // the button opens the garage on that exact speeder (a podracer, not customisable yet, its vehicle card)
        sectionWithButton(container, [line || '​'], linked ? null : [garage.openId(v) ?? `vehicle_${vehicle.id}`, vehicle.name, emoji.named(vehicle.emoji) || emoji.vehicle[v.vehicleClass]])
    }

    const shownAbilities = new Set()  // button ids must be unique within the message
    for (const s of r.styles) {
        const { modes, style: st, build } = s
        container.addSeparatorComponents(separator())
        // Beside it, a button to its card, which names it (so no heading then): the racer style's, or for a podracer
        // pilot's pod, the vehicle's
        const card = data.styles.find(x => x.name == st.name), pod = !card && data.vehicleByName(st.name)
        sectionWithButton(container, [
            !card && !pod && `### ${styleName(st)}`,
            r.styles.length > 1 && `-# ${modes.join(' / ')}`,
            st.description && `*${st.description}*`,
            ...st.traits.map(t => `-# ${[emoji.named(t.emoji), `**${t.name}**`].filter(Boolean).join(' ')}: ${emojify(t.description)}`),
        ], card ? [`style_${card.id}`, card.name, emoji.named(card.emoji)] : pod ? [`vehicle_${pod.id}`, pod.name, emoji.vehicle[pod.class]] : null)
        // Its starting abilities, each what it does beside a button to its card
        for (const a of abilitiesOf(st).filter(a => !shownAbilities.has(a.id))) {
            shownAbilities.add(a.id)
            sectionWithButton(container, [abilityText(a)], [`ability_${a.id}`, a.name, emoji.named(a.emoji)])
        }
        for (const v of speedersOf(s)) addSpeeder(v, build, pod && pod.id == v.vehicle)
        if (build) container.addTextDisplayComponents(text(statLines(build.build, build.maxEnergy).join('\n')))
    }

    for (const f of r.favors.map(data.favor)) {
        container.addSeparatorComponents(separator())
        sectionWithButton(container, [emojify(f.ranks[0].rich), unlockLine(f.ranks[0].unlock)], [`favor_${f.id}`, f.name, emoji.named(f.emoji)])
    }

    return page(container, files, [characterSelect(r.id)])
}

// --- mysteries ---

function mysterySelect(current) {
    return select('mystery', 'Pick a mystery encounter', data.mysteries.map(m => ({
        label: m.title, value: m.id, emoji: face(m.character), description: `${m.character} / ${m.parts[0].brief.replace(/\{emoji:\w+\}\s*|\*\*/g, '')}`.slice(0, 100),
    })), current)
}

function mysteriesOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Mysteries'), '# Mystery Encounters',
        `${data.mysteries.length} encounters that can turn up on the campaign map. Titles are ours; the game doesn't name them.`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.mysteries.map(m => `${face(m.character)} **${m.title}** / ${m.character}${m.favors.length ? ` / ${emoji.named('kw_Favor')}` : ''}`).join('\n')))
    return page(container, new Files(), [mysterySelect()])
}

// One outcome as a line: "30% → Spent 5,000, then 2 days later Fola Kanjen: 20,000 received"
// An outcome's own text, naming the favor when it unlocks one
const outcomeText = o => [o.text && emojify(o.text), o.favor && `(**${data.favor(o.favor).name}**)`].filter(Boolean).join(' ')
function outcomeLine(o) {
    const later = o.followUp && (o.followUp.outcomes.length
        ? o.followUp.outcomes.map(f => `${f.chance != null ? `${f.chance}%: ` : ''}${outcomeText(f)}`).join(' or ')
        : 'nothing comes back')
    const when = o.followUp && `${o.followUp.days ? `${o.followUp.days} days later` : 'later'}, ${o.followUp.character}: ${later}`
    return `-# ${o.chance != null ? `**${o.chance}%** ` : ''}→ ${[outcomeText(o), when].filter(Boolean).join(', then ')}`
}

function mysteryInfo(mysteryId) {
    const m = data.mystery(mysteryId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const conditions = p => [...p.requires, p.lastPlanet && `Offered up to planet ${p.lastPlanet}`].filter(Boolean)
    const first = m.parts[0]
    header(container, [
        crumbs('Mysteries', m.character),
        `# ${m.title}`,
        `*${emojify(first.brief)}*`,
        conditions(first).length && `-# ${conditions(first).join(' / ')}`,
    ], files.add(m.image))

    // Parts of a sequence each have their own offer; versions (one per act) share it
    const versions = m.parts.every(p => p.brief == first.brief)
    m.parts.forEach((p, i) => {
        const lines = []
        if (m.parts.length > 1) {
            const same = p.brief == first.brief
            lines.push(`### ${p.label ?? `${versions ? 'Version' : 'Part'} ${i + 1}`}`)
            if (i && !same) lines.push(`*${emojify(p.brief)}*`)
            if (i && conditions(p).length) lines.push(`-# ${conditions(p).join(' / ')}`)
        }
        for (const c of p.choices) {
            lines.push(`**${c.text}**${c.fallback ? ' *(default)*' : ''}`)
            if (c.info) lines.push(`-# ${emojify(c.info)}`)
            lines.push(...c.outcomes.map(outcomeLine))
        }
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(lines.join('\n')))
    })

    const rival = data.rivals.find(r => m.character.startsWith(r.name.split(' & ')[0]) || m.character == r.name)
    const related = [
        ...m.favors.map(data.favor).map(f => ({ label: f.name, value: `favor:${f.id}`, description: 'Favor it unlocks', emoji: emoji.named(f.emoji) })),
        rival && { label: rival.name, value: `rival:${rival.id}`, description: 'Rival' },
    ].filter(Boolean)
    return page(container, files, [mysterySelect(m.id), ...(related.length ? [select('goto', 'Related', related)] : [])])
}

// --- status effects ---

// Long mention lists stop at a line break with a note, leaving room for the header
const trimText = t => t.length > 3000 ? `${t.slice(0, t.lastIndexOf('\n', 3000))}\n-# …and more` : t

function statusSelect(current) {
    return select('status', 'Pick a status effect', data.statuses.map(s => ({
        label: s.name, value: s.id, emoji: emoji.named(s.emoji), description: s.description.slice(0, 100),
    })), current)
}

function statusesOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const line = s => `${emoji.named(s.emoji)} **${s.name}**: ${s.description}`
    header(container, [crumbs('Status effects'), '# Status effects'])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(['### Positive', ...data.statuses.filter(s => s.positive).map(line),
        '### Negative', ...data.statuses.filter(s => !s.positive).map(line)].join('\n')))
    return page(container, new Files(), [statusSelect()])
}

function statusInfo(statusId) {
    const s = data.status(statusId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    // Mentions: anything whose text names the effect ("Surging", "System Malfunction")
    const mentions = t => new RegExp(`\\b${s.name}\\b`).test(t ?? '')
    const abilities = data.abilities.filter(a => mentions(a.description))
    const traits = data.styles.flatMap(st => st.ranks.flatMap(r => r.traits.filter(t => mentions(t.description)).map(t => ({ st, r, t }))))
    const favors = data.favors.filter(f => f.ranks.some(r => mentions(r.description)))
    const keyword = data.partKeywords.find(k => k.name == s.name)
    const parts = keyword ? data.partsWithKeywords([keyword.id]) : []

    header(container, [
        crumbs('Status effects', s.positive ? 'Positive' : 'Negative'),
        `# ${s.name}`,
        `*${s.description}*`,
        [s.stacks != null && (s.stacks ? 'Stacks' : "Doesn't stack"), !s.positive && 'Cleared by Status Scrubber'].filter(Boolean).map(x => `-# ${x}`).join('\n'),
    ], files.add(s.icon))

    const sections = [
        abilities.length && ['### Abilities', `-# ${abilities.map(a => `${emoji.named(a.emoji)} ${a.name}`).join(' / ')}`],
        traits.length && ['### Racer style traits', ...traits.map(({ st, r, t }) => `-# ${emoji.named(st.emoji)} **${st.name}** ${ROMAN[r.rank]}: ${t.name}`)],
        favors.length && ['### Favors', `-# ${favors.map(f => `${emoji.named(f.emoji)} ${f.name}`).join(' / ')}`],
        parts.length && ['### Parts', `-# ${parts.length} parts mention it; open the parts finder below`],
    ].filter(Boolean)
    if (sections.length) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(trimText(sections.flat().join('\n'))))
    }

    const related = [
        keyword && parts.length && { label: `Parts with ${s.name}`, value: `keyword:${keyword.id}`, description: `${parts.length} parts`, emoji: emoji.named(s.emoji) },
        ...abilities.map(a => ({ label: a.name, value: `ability:${a.id}`, description: 'Ability', emoji: emoji.named(a.emoji) })),
        ...[...new Set(traits.map(x => x.st))].map(st => ({ label: st.name, value: `style:${st.id}`, description: 'Racer style', emoji: emoji.named(st.emoji) })),
        ...favors.map(f => ({ label: f.name, value: `favor:${f.id}`, description: 'Favor', emoji: emoji.named(f.emoji) })),
    ].filter(Boolean).slice(0, 25)
    return page(container, files, [statusSelect(s.id), ...(related.length ? [select('goto', 'Parts, abilities, styles and favors with it', related)] : [])])
}

// --- backers (sponsors) ---
// The game calls sponsors "backers" everywhere the player sees them, so the cards do too.

function backerSelect(current) {
    return select('backer', 'Pick a backer', data.sponsors.map(s => ({
        label: s.name, value: s.id, emoji: emoji.named(s.emoji),
        description: `${s.person} / Penalty: ${s.penalty}`.slice(0, 100),
    })), current)
}

const unitText = (n, units) => units == 's' ? `${n}s` : `${n} ${units.toLowerCase()}`
// "Abilities" -> "ability", "Special Corners" -> "special corner", "s" -> "second"
const perUnit = units => units == 's' ? 'second' : units.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '')

function backersOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Backers'), '# Backers',
        'Pick a backer for a tour, then one of their contracts: every time you do its action, you earn credits.'])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.sponsors.map(s =>
        `${emoji.named(s.emoji)} **${s.name}** / ${s.person}\n-# Penalty: ${s.penalty}`).join('\n')))
    return page(container, new Files(), [backerSelect()])
}

function backerInfo(sponsorId) {
    const s = data.sponsor(sponsorId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [
        crumbs('Backers'),
        `# ${s.name}`,
        `**${s.person}**`,
        s.bio && `*${s.bio}*`,
        s.startingCredits && `Start the tour with ${emoji.credits} ${s.startingCredits.toLocaleString('en-US')}`,
    ], files.add(s.icon))

    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(['### Contracts', '-# Pick one; each action pays out, and the target rises planet by planet',
        ...s.contracts.map(c => [
            `**${c.objective.replace(/\.$/, '')}**`,
            `-# ${emoji.credits} ${c.credits} per ${perUnit(c.units)} / target ${c.targets[0]} → ${unitText(c.targets.at(-1), c.units)}`,
        ].join('\n'))].join('\n')))

    const favor = s.favor && data.favor(s.favor)
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text([
        '### Penalty', `-# ${s.penalty}`,
        ...(favor ? ['### Favor', `${emoji.named(favor.emoji)} **${favor.name}**: ${emojify(favor.ranks[0].rich)}`, unlockLine(favor.ranks[0].unlock)] : []),
    ].filter(Boolean).join('\n')))
    return page(container, files, [backerSelect(s.id), ...(favor ? [buttons([`favor_${favor.id}`, favor.name, emoji.named(favor.emoji)])] : [])])
}

// --- Tales of Podracing ---

function taleSelect(current) {
    return select('tale', 'Pick a tale', data.tales.map(t => ({
        label: `${t.number}. ${t.name}`, value: t.id, emoji: emoji.named(t.emoji),
        description: `${t.track ? data.track(t.track).name : ''} / ${t.objectives.filter(o => !/^Finish in/.test(o)).join(' ') || 'Win the race'}`.slice(0, 100),
    })), current)
}

function talesOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Tales of Podracing'), '# Tales of Podracing',
        `Sebulba's old races, replayed as him in his ${data.vehicle('plug-f-mammoth').name}. Win one to unlock the next.`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.tales.map(t =>
        `${emoji.named(t.emoji)} **${t.number}. ${t.name}** / ${t.planet ? emoji.planet[t.planet] : ''} ${t.track ? data.track(t.track).name : ''}`).join('\n')))
    return page(container, new Files(), [taleSelect()])
}

function taleInfo(taleId) {
    const t = data.tale(taleId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const track = t.track && data.track(t.track)
    const pod = t.pod && data.vehicle(t.pod)
    const abilities = t.abilities.map(data.ability).filter(Boolean)
    header(container, [
        crumbs('Tales of Podracing', `Tale ${t.number} of ${data.tales.length}`),
        `# ${t.name}`,
        [track && `${emoji.planet[t.planet]} **${track.name}**`, t.reverse && emoji.named('reverse'), t.condition].filter(Boolean).join(' / '),
        `${emoji.vehicle.Podracer} Sebulba${pod ? ` in the ${pod.name}` : ''}${abilities.length ? ` / ${abilities.map(a => `${emoji.named(a.emoji)} ${a.name}`).join(', ')}` : ''}`,
    ], files.add(t.icon))

    const won = t.rewards.filter(r => r.kind == 'ability').map(r => data.ability(r.id)).filter(Boolean)
    const unlocked = t.rewards.filter(r => r.kind == 'unlock').map(r => data.ability(r.id)).filter(Boolean)
    const favors = t.rewards.filter(r => r.kind == 'favor').map(r => data.favor(r.id))
    const cosmetics = t.rewards.filter(r => r.kind == 'palette' || r.kind == 'livery')
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text([
        '### To win', ...t.objectives.map(o => `-# ${o}`),
        '### On the grid', `-# ${t.opponents.map(o => `${face(o.name)} ${o.vehicle ? `${o.name} (${data.vehicle(o.vehicle).name})` : o.name}`).join(' / ')}`,
        ...(t.rewards.length ? ['### Rewards',
            ...won.map(a => `${emoji.named(a.emoji)} **${a.name}**`),
            unlocked.length && `-# Unlocks ${unlocked.map(a => `${emoji.named(a.emoji)} ${a.name}`).join(', ')} in the campaign`,
            ...favors.map(f => `${emoji.named(f.emoji)} **${f.name}** favor: ${emojify(f.ranks[0].rich)}`),
            ...cosmetics.map(c => `**${c.name}** ${c.kind == 'palette' ? 'livery palette' : 'livery'}`),
        ] : []),
    ].filter(Boolean).join('\n')))

    const i = data.tales.indexOf(t)
    const steps = [i > 0 && [`tale_${data.tales[i - 1].id}`, `← ${data.tales[i - 1].name}`], i < data.tales.length - 1 && [`tale_${data.tales[i + 1].id}`, `${data.tales[i + 1].name} →`]].filter(Boolean)
    const related = [
        ...[...won, ...unlocked].map(a => ({ label: a.name, value: `ability:${a.id}`, description: 'Ability', emoji: emoji.named(a.emoji) })),
        ...favors.map(f => ({ label: f.name, value: `favor:${f.id}`, description: 'Favor', emoji: emoji.named(f.emoji) })),
        track && { label: track.name, value: `track:${track.id}`, description: 'Track', emoji: emoji.planet[t.planet] },
        ...[pod, ...t.opponents.map(o => o.vehicle && data.vehicle(o.vehicle))].filter(Boolean).map(v => ({ label: v.name, value: `vehicle:${v.id}`, description: v.pilot ? `${v.pilot}'s podracer` : 'Podracer', emoji: emoji.vehicle.Podracer })),
    ].filter(Boolean).slice(0, 25)
    return page(container, files, [taleSelect(t.id), ...(steps.length ? [buttons(...steps)] : []), select('goto', 'Its rewards, track and podracers', related)])
}

// --- liveries ---
// A livery is a palette (3 colours), a pattern (per vehicle class) and a finish (patina). Menus go
// kind > group > item: livery_pgroup (palette groups), livery_palette, livery_pclass (pattern classes), livery_pattern.

// --- achievements ---

// Steam hides these until earned, so their descriptions are spoilers here too
const achievementText = a => a.hidden ? `||${a.description}||` : a.description
const steamPercent = a => {
    const p = achievements.percent(a.steamId)
    return p == null ? null : `${p < 10 ? p.toFixed(1) : Math.round(p)}%`
}

function achievementGroupSelect(current) {
    return select('achgroup', 'Pick a group', data.achievementGroups.map(g => {
        const list = data.achievementsInGroup(g.id)
        return { label: g.name, value: g.id, emoji: emoji.named(list[0].emoji), description: `${list.length} achievement${list.length == 1 ? '' : 's'}` }
    }), current)
}

function achievementSelect(groupId, current) {
    return select('achievement', 'Pick an achievement', data.achievementsInGroup(groupId).map(a => ({
        label: a.name, value: a.id, emoji: emoji.named(a.emoji),
        description: [a.hidden ? 'Hidden' : a.description, steamPercent(a)].filter(Boolean).join(' / ').slice(0, 100),
    })), current)
}

// The front page lists the groups with their badges; a group's page lists its achievements with how many have each
function achievementsOverview(groupId) {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const group = groupId && data.achievementGroup(groupId)
    if (!group) {
        header(container, [crumbs('Achievements'), '# Achievements',
            `${data.achievements.length} achievements, with how many Steam players have each. Hidden ones are under spoilers.`])
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(data.achievementGroups.map(g =>
            `**${g.name}**\n${data.achievementsInGroup(g.id).map(a => emoji.named(a.emoji)).join(' ')}`).join('\n')))
        return page(container, new Files(), [achievementGroupSelect()])
    }
    header(container, [crumbs('Achievements', group.name), `# ${group.name}`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.achievementsInGroup(group.id).map(a =>
        `${emoji.named(a.emoji)} **${a.name}**${steamPercent(a) ? ` / ${steamPercent(a)}` : ''}\n-# ${achievementText(a)}`).join('\n')))
    return page(container, new Files(), [achievementGroupSelect(group.id), achievementSelect(group.id)])
}

// A related card ("style:redliner") as a menu option
function relatedOption(value) {
    const [kind, id] = value.split(':')
    const item = {
        arcade: () => ({ label: 'Arcade', description: 'All events', emoji: emoji.event.race }),
        status: () => { const s = data.status(id); return { label: s.name, description: 'Status effect', emoji: emoji.named(s.emoji) } },
        style: () => { const s = data.style(id); return { label: s.name, description: 'Racer style', emoji: emoji.named(s.emoji) } },
        rival: () => { const r = data.rival(id); return { label: r.name, description: r.champion ? 'Champion' : 'Rival', emoji: face(r.name) } },
        favor: () => { const f = data.favor(id); return { label: f.name, description: `${f.character}'s favor`, emoji: emoji.named(f.emoji) } },
        tale: () => { const t = data.tale(id); return { label: t.name, description: 'Tales of Podracing', emoji: emoji.named(t.emoji) } },
        ability: () => { const a = data.ability(id); return { label: a.name, description: 'Ability', emoji: emoji.named(a.emoji) } },
        backer: () => { const s = data.sponsor(id); return { label: s.name, description: 'Backer', emoji: emoji.named(s.emoji) } },
    }[kind]?.()
    return item && { ...item, value }
}

// The two Arcade achievements also show who here has the golds for them, from the saved times
function goldsSection(a) {
    const all = achievements.GOLDS_FOR_ALL, golds = achievements.golds()
    const target = a.key == 'Arcade_AllGold' ? all : 1
    const done = golds.filter(g => g.golds >= target).length
    const line = (g, i) => `${place(i + 1)} ${emoji.medal.gold} **${Math.min(g.golds, all)}**/${all} ${racerName(g.user)}${g.golds >= all ? ` ${emoji.named('tick')}` : ''}`
    const lines = [`### On this server`,
        `-# ${done ? `${done} racer${done == 1 ? ' has' : 's have'} ${target == 1 ? 'a gold' : `${all} golds`}` : `No one has ${target == 1 ? 'a gold' : `${all} golds`} yet`} in their saved times`,
        ...golds.slice(0, 5).map(line)]
    const mine = golds.findIndex(g => g.user == viewer.id())
    if (mine >= 5) lines.push(line(golds[mine], mine))
    return lines.join('\n')
}

function achievementInfo(achievementId) {
    const a = data.achievement(achievementId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    const group = data.achievementGroup(a.group)
    const p = achievements.percent(a.steamId)
    header(container, [
        crumbs('Achievements', group.name),
        `# ${a.name}`,
        achievementText(a),
        `-# ${[...a.modes, a.hidden && 'Hidden on Steam', a.target && `Progress out of ${a.target}`].filter(Boolean).join(' / ')}`,
        p != null && `${segments(Math.round(p / 10))} **${steamPercent(a)}** of Steam players`,
    ], files.add(a.icon))
    if (a.key.startsWith('Arcade_')) {
        container.addSeparatorComponents(separator())
        container.addTextDisplayComponents(text(goldsSection(a)))
    }
    const related = a.related.map(relatedOption).filter(Boolean)
    return page(container, files, [achievementGroupSelect(a.group), achievementSelect(a.group, a.id), ...(related.length ? [select('goto', 'Related', related)] : [])])
}

const LIVERY_GROUPS = ['Starter', 'Shop', 'Rivals', 'Podracing', 'Editions', 'Multiplayer']
const kitCost = n => n ? `${emoji.named('KitPoints')} ${n}` : null
const liveryLine = x => [x.kitPoints && kitCost(x.kitPoints), x.unlock].filter(Boolean).join(' / ') || 'Free'

function paletteGroupSelect(current) {
    return select('livery_pgroup', 'Browse palettes', LIVERY_GROUPS.filter(g => data.palettesIn(g).length).map(g => ({
        label: `${g} palettes`, value: g, description: `${data.palettesIn(g).length} palettes`, emoji: emoji.named(data.palettesIn(g)[0].emoji),
    })), current)
}
function paletteSelect(group, current) {
    return select('livery_palette', `Pick a ${group.toLowerCase()} palette`, data.palettesIn(group).map(p => ({
        label: p.name, value: p.id, emoji: emoji.named(p.emoji), description: liveryLine(p).replace(/<a?:\w+:\d+>\s*/g, '').slice(0, 100),
    })), current)
}
function patternClassSelect(current) {
    return select('livery_pclass', 'Browse patterns', data.classes.filter(c => data.patternsFor(c.name).length).map(c => ({
        label: `${c.name} patterns`, value: c.id, description: `${data.patternsFor(c.name).length} patterns`, emoji: emoji.vehicle[c.name],
    })), current)
}
function patternSelect(className, current) {
    return select('livery_pattern', `Pick a ${className.toLowerCase()} pattern`, data.patternsFor(className).map(p => ({
        label: p.name, value: p.id, description: liveryLine(p).replace(/<a?:\w+:\d+>\s*/g, '').slice(0, 100),
    })), current)
}

function liveriesOverview() {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Liveries'), '# Liveries', 'A livery is a colour palette, a pattern for your vehicle class, and a finish.'])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text([
        '### Palettes', ...LIVERY_GROUPS.filter(g => data.palettesIn(g).length).map(g =>
            `${data.palettesIn(g).slice(0, 6).map(p => emoji.named(p.emoji)).join('')} **${g}** / ${data.palettesIn(g).length}`),
        '### Patterns', ...data.classes.filter(c => data.patternsFor(c.name).length).map(c => `${emoji.vehicle[c.name]} **${c.name}** / ${data.patternsFor(c.name).length}`),
        '### Finishes', ...data.patinas.map(p => `**${p.name}** / ${liveryLine(p)}`),
    ].join('\n')))
    return page(container, new Files(), [paletteGroupSelect(), patternClassSelect()])
}

function paletteGroupInfo(group) {
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Liveries', 'Palettes'), `# ${group} palettes`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.palettesIn(group).map(p => `${emoji.named(p.emoji)} **${p.name}** / ${liveryLine(p)}`).join('\n')))
    return page(container, new Files(), [paletteGroupSelect(group), paletteSelect(group)])
}

function paletteInfo(paletteId) {
    const p = data.palette(paletteId)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [
        crumbs('Liveries', 'Palettes', p.group),
        `# ${p.name}`,
        `-# ${p.colors.map((c, i) => `${i ? '' : 'Body '}\`${c}\``).join(' / ')}`,
        kitCost(p.kitPoints),
        unlockLine(p.unlock),
    ], files.add(`assets/emoji/${p.emoji}.png`))
    return page(container, files, [paletteGroupSelect(p.group), paletteSelect(p.group, p.id)])
}

function patternClassInfo(classId) {
    const c = data.vehicleClassById(classId)
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [crumbs('Liveries', 'Patterns'), `# ${emoji.vehicle[c.name]} ${c.name} patterns`])
    container.addSeparatorComponents(separator())
    container.addTextDisplayComponents(text(data.patternsFor(c.name).map(p => `**${p.name}** / ${liveryLine(p)}`).join('\n')))
    return page(container, new Files(), [patternClassSelect(c.id), patternSelect(c.name)])
}

function patternInfo(patternId) {
    const p = data.pattern(patternId)
    const c = data.classes.find(x => x.name == p.class)
    const files = new Files()
    const container = new ContainerBuilder().setAccentColor(DEFAULT_COLOR)
    header(container, [
        crumbs('Liveries', 'Patterns', p.class),
        `# ${p.name}`,
        `${emoji.vehicle[p.class]} ${p.class}${p.kitPoints ? ` / ${kitCost(p.kitPoints)}` : ''}`,
        unlockLine(p.unlock),
        '-# Seen from above, nose to the right, in its own palette',
    ])
    gallery(container, files.add(p.image))
    return page(container, files, [patternClassSelect(c.id), patternSelect(p.class, p.id)])
}

module.exports = { cardState, scenariosOverview, tourInfo, mpStopInfo, mpRaceInfo, fullGameInfo, achievementInfo, achievementsOverview, bountyPosted, cumulativeView, characterInfo, charactersOverview, standingEmoji, buildExpanded, creditsCard, creditsTop, liveriesOverview, paletteGroupInfo, paletteInfo, patternClassInfo, patternInfo, taleInfo, talesOverview, backerInfo, backersOverview, statusInfo, statusesOverview, mysteryInfo, mysteriesOverview, rivalInfo, rivalsOverview, favorInfo, favorsOverview, vehicleInfo, vehicleClassInfo, vehiclesOverview, abilityInfo, abilitiesOverview, arcadeOverview, arcadeCategory, arcadeEvent, trackInfo, planetInfo, scenarioInfo, styleInfo, partInfo, parseKeywordMask }
