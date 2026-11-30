const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const data = require('../swgr/data.js')
const records = require('../records.js')
const { submit } = require('../submit.js')

// The quick way to save a time: pick the arcade event, scenario, tour (its final race) or a tour's race (autocomplete), type the time, done. Server managers
// and /submitter people can name a racer to submit for someone else. An exact repeat isn't saved twice.
const boards = () => [
    ...data.events.map(e => ({ value: `arcade:${e.id}`, name: `${e.name} (Arcade)` })),
    ...data.scenarios.map(sc => ({ value: `scenario:${sc.id}`, name: `${sc.name} (Scenario)` })),
    ...data.tours.map(t => ({ value: `tour:${t.id}`, name: `${t.name} (final race)` })),
    ...data.tourRaces.map(r => ({ value: `mprace:${r.id}`, name: `${r.name} (${data.tour(r.tour).name}, ${data.planet(r.planet).name})` })),
    ...data.fullGame.map(c => ({ value: `fullgame:${c.id}`, name: `${c.name} (full game, real time)` })),
]
// Boards whose name has every word typed ("mp" for multiplayer, "pod" for podracing), names starting with it first
const ALIASES = { mp: 'multiplayer', pod: 'podracing' }
const search = (list, q) => {
    q = q.toLowerCase().trim()
    const terms = q.split(/\s+/).filter(Boolean).map(w => ALIASES[w] ?? w)
    return list.filter(b => terms.every(w => b.name.toLowerCase().includes(w)))
        .sort((a, b) => !q ? 0 : b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q))
}

module.exports = {
    boards,
    search,
    data: new SlashCommandBuilder()
        .setName('submit')
        .setDescription('submit a time for an arcade event, scenario, multiplayer tour or full-game run')
        .addStringOption(o => o.setName('board').setDescription('the arcade event, scenario or tour (its final race)').setRequired(true).setAutocomplete(true))
        .addStringOption(o => o.setName('time').setDescription('e.g. 1:08.92, or just the digits: 10892').setRequired(true).setMaxLength(12))
        .addUserOption(o => o.setName('racer').setDescription('submit for someone else (server managers and submitters)'))
        .addStringOption(o => o.setName('platform').setDescription('default: your last one, else your console role')
            .addChoices(...records.PLATFORMS.map(p => ({ name: p, value: p }))))
        .addStringOption(o => o.setName('proof').setDescription('a link to a video or screenshot').setMaxLength(200))
        .addStringOption(o => o.setName('notes').setDescription('anything worth noting').setMaxLength(120))
        .addStringOption(o => o.setName('difficulty').setDescription('a full-game run: the difficulty it was on')
            .addChoices(...data.difficulties.map(d => ({ name: d, value: d }))))
        // A multiplayer tour's times: who raced, podium or underdog, and the race's layout when it has several
        .addStringOption(o => o.setName('character').setDescription('a multiplayer time: who you raced as')
            .addChoices(...[...new Map(data.tours.flatMap(t => data.tourCharacters(t.id)).map(r => [r.id, r])).values()].map(r => ({ name: r.name, value: r.id }))))
        .addStringOption(o => o.setName('run').setDescription('a multiplayer time: a podium or an underdog run')
            .addChoices({ name: 'Podium run', value: 'podium' }, { name: 'Underdog run', value: 'underdog' }))
        .addStringOption(o => o.setName('layout').setDescription('a multiplayer race with more than one layout: which')
            .addChoices({ name: 'Standard', value: 'standard' }, { name: 'With mines', value: 'mines' }, { name: 'Scorching', value: 'scorching' }))
        .addStringOption(o => o.setName('vehicle').setDescription('a Multiplayer Tour time: the vehicle class you raced')
            .addChoices(...records.VEHICLES.map(v => ({ name: data.vehicleClassById(v).name, value: v })))),
    async execute({ interaction, member_id } = {}) {
        const o = interaction.options
        let [kind, target] = o.getString('board').split(':')
        if (!target) {  // typed a name instead of picking: take the best match
            const hit = boards().find(b => b.name.toLowerCase().startsWith(kind.toLowerCase()))
            ;[kind, target] = hit ? hit.value.split(':') : []
        }
        const result = await submit({ kind, target, member: interaction.member, memberId: member_id, racer: o.getUser('racer'),
            time: o.getString('time'), platform: o.getString('platform'), proof: o.getString('proof'), notes: o.getString('notes'), difficulty: o.getString('difficulty'),
            character: o.getString('character'), run: o.getString('run'), layout: o.getString('layout'), vehicle: o.getString('vehicle') })
        await interaction.reply({ content: result.error ?? result.receipt ?? result.message, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } })
    },
    async autocomplete(interaction) {
        const q = interaction.options.getFocused().toLowerCase()
        await interaction.respond(search(boards(), q).slice(0, 25))
    },
}
