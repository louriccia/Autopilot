const { ModalBuilder, TextInputBuilder, TextInputStyle, LabelBuilder, UserSelectMenuBuilder, StringSelectMenuBuilder, MessageFlags } = require('discord.js')
const records = require('../records.js')
const emoji = require('../data/discord/emoji.js')
const data = require('../swgr/data.js')
const pages = require('../swgr/pages.js')
const viewer = require('../viewer.js')
const { database } = require('../firebase.js')
const { submit } = require('../submit.js')

// Submitting a time for an arcade event, scenario or tour (its final race), like Botto's random challenge "Submit" button:
//   time_open_<kind>_<target>   the card's Submit time button: opens the form
//   time_save_<kind>_<target>   the form: saves the time (src/submit.js) and redraws the card with it on the leaderboard
// People who may submit for others (server managers, /submitter) get a "Racer" picker in the form.
// A tour's boards (its final, its races) ask who raced (the tour's characters) and the run (podium or underdog, with
// the layout on a race that has several, and the vehicle class on a speeder tour) in place of notes; submitters get the Racer picker in place of the platform,
// which is then the racer's usual one.
const KINDS = {
    arcade: { item: data.event, page: pages.arcadeEvent },
    scenario: { item: data.scenario, page: pages.scenarioInfo },
    tour: { item: data.tour, page: pages.tourInfo },
    mprace: { item: data.tourRace, page: pages.mpRaceInfo },
    fullgame: { item: data.fullGameCategory, page: pages.fullGameInfo },
}
const whisper = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral })

module.exports = {
    name: 'time',
    async execute({ interaction, args, member_id } = {}) {
        const [step, kind, target] = args
        const item = KINDS[kind]?.item(target)
        if (!item) return whisper(interaction, "That event isn't around anymore.")
        if (!database) return whisper(interaction, "Times can't be saved right now (no database).")

        if (step == 'open') {
            const field = (id, style, { required = false, placeholder, value, max } = {}) => {  // the Label carries the name: Discord rejects a labelled input inside one
                const input = new TextInputBuilder().setCustomId(id).setStyle(style).setRequired(required)
                if (placeholder) input.setPlaceholder(placeholder)
                if (value) input.setValue(value)
                if (max) input.setMaxLength(max)
                return input
            }
            // Platform: one of the fixed choices, preselected with their usual one; left unpicked for people who can pick
            // another racer, so it falls back to the racer's own (src/submit.js) instead of theirs
            const forOthers = records.canSubmitForOthers(interaction.member)
            const usual = forOthers ? '' : records.defaultPlatform(member_id, interaction.member)
            const platform = new StringSelectMenuBuilder().setCustomId('platform').setRequired(false).setMinValues(0).setMaxValues(1)
                .setPlaceholder(forOthers ? "Leave empty for the racer's usual platform" : 'Pick a platform')
                .addOptions(records.PLATFORMS.map(p => ({ label: p, value: p, emoji: emoji.named(`platform_${p}`), default: p == usual })))
            // A full-game run asks for its difficulty where the others have notes (a form holds five fields)
            const fullGame = kind == 'fullgame'
            const tour = kind == 'tour' ? item : kind == 'mprace' ? data.tour(item.tour) : null
            const difficulty = new StringSelectMenuBuilder().setCustomId('difficulty').setRequired(false).setMinValues(0).setMaxValues(1)
                .setPlaceholder('Pick the difficulty').addOptions(data.difficulties.map(d => ({ label: d, value: d })))
            const modal = new ModalBuilder()
                .setCustomId(`time_save_${kind}_${target}`)
                .setTitle(`Submit a time: ${item.name}`.slice(0, 45))
            if (tour) {
                // Who raced: their last character on this tour preselected
                const last = records.allTimes().find(t => t.user == member_id && t.character && (t.kind == 'tour' ? t.target : data.tourRace(t.target)?.tour) == tour.id)?.character
                const character = new StringSelectMenuBuilder().setCustomId('character').setRequired(true).setMinValues(1).setMaxValues(1).setPlaceholder('Who you raced as')
                    .addOptions(data.tourCharacters(tour.id).map(r => ({ label: r.name, value: r.id, emoji: emoji.named(data.characterEmoji(r.name)), default: r.id == last })))
                // Podium or underdog, times each layout the race has besides the standard one ("Underdog run, with mines"),
                // and on a speeder tour times the vehicle class raced ("Underdog / Skim Speeder"): a form holds five fields,
                // so the class shares this one (value run:layout:vehicle)
                const layouts = kind == 'mprace' && item.layouts.length > 1 ? item.layouts : ['Standard']
                const vehicles = tour.vehicles == 'Podracer' ? [null] : records.VEHICLES
                const runLabel = r => r == 'podium' ? 'Podium' : 'Underdog'
                const run = new StringSelectMenuBuilder().setCustomId('run').setRequired(true).setMinValues(1).setMaxValues(1)
                    .setPlaceholder(vehicles[0] ? 'Podium or underdog run, and your vehicle' : 'Podium or underdog run')
                    .addOptions(records.RUNS.flatMap(r => layouts.flatMap(l => vehicles.map(v => ({
                        label: `${v ? `${runLabel(r)} / ${data.vehicleClassById(v).name}` : `${runLabel(r)} run`}${l == 'Standard' ? '' : `, ${l == 'Mines' ? 'with mines' : 'Scorching'}`}`,
                        value: [r, l.toLowerCase(), v].filter(Boolean).join(':'),
                        description: r == 'podium' ? 'Racing at the front, without the underdog rewards' : 'Labelled Underdog during the tour (a 12th place on your record)',
                        emoji: v ? emoji.vehicle[data.vehicleClassById(v).name] : emoji.named(r == 'podium' ? 'run_Favourite' : 'run_Underdog'),
                    })))))
                modal.addLabelComponents(
                    new LabelBuilder().setLabel('Time').setTextInputComponent(field('time', TextInputStyle.Short, { required: true, placeholder: '2:09.01 or 20901', max: 12 })),
                    new LabelBuilder().setLabel('Character').setStringSelectMenuComponent(character),
                    new LabelBuilder().setLabel(vehicles[0] ? 'Run and vehicle' : 'Run').setStringSelectMenuComponent(run),
                    new LabelBuilder().setLabel('Proof (optional)').setDescription('A link to a video or screenshot')
                        .setTextInputComponent(field('proof', TextInputStyle.Short, { placeholder: 'https://youtu.be/…', max: 200 })),
                    forOthers ? new LabelBuilder().setLabel('Racer').setDescription('Leave empty to submit your own time')
                        .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId('racer').setMinValues(0).setMaxValues(1).setRequired(false))
                        : new LabelBuilder().setLabel('Platform').setStringSelectMenuComponent(platform))
                return interaction.showModal(modal)
            }
            modal.addLabelComponents(
                    new LabelBuilder().setLabel('Time').setTextInputComponent(field('time', TextInputStyle.Short, { required: true, placeholder: fullGame ? '2:44:44.35 (real time)' : '1:08.92 or 10892', max: 12 })),
                    new LabelBuilder().setLabel('Platform').setStringSelectMenuComponent(platform),
                    new LabelBuilder().setLabel('Proof (optional)').setDescription('A link to a video or screenshot')
                        .setTextInputComponent(field('proof', TextInputStyle.Short, { placeholder: 'https://youtu.be/…', max: 200 })),
                    fullGame ? new LabelBuilder().setLabel('Difficulty').setStringSelectMenuComponent(difficulty)
                        : new LabelBuilder().setLabel('Notes (optional)').setTextInputComponent(field('notes', TextInputStyle.Short, { max: 120 })))
            if (forOthers) {
                modal.addLabelComponents(new LabelBuilder().setLabel('Racer').setDescription('Leave empty to submit your own time')
                    .setUserSelectMenuComponent(new UserSelectMenuBuilder().setCustomId('racer').setMinValues(0).setMaxValues(1).setRequired(false)))
            }
            return interaction.showModal(modal)
        }

        // step == 'save'
        const f = interaction.fields
        const optional = fn => { try { return fn() } catch { return null } }  // a field the form didn't have
        const racer = optional(() => f.getSelectedUsers('racer'))?.first()
        const [run, layout, vehicle] = optional(() => f.getStringSelectValues('run')[0])?.split(':') ?? []
        const result = await submit({ kind, target, member: interaction.member, memberId: member_id, racer,
            time: f.getTextInputValue('time'), platform: optional(() => f.getStringSelectValues('platform')[0]), proof: f.getTextInputValue('proof'),
            ...(kind == 'fullgame' ? { difficulty: f.getStringSelectValues('difficulty')[0] }
                : run ? { character: f.getStringSelectValues('character')[0], run, layout, vehicle }
                : { notes: f.getTextInputValue('notes') }) })
        if (result.error) return whisper(interaction, result.error)
        if (interaction.isFromMessage()) {
            await interaction.update({ ...viewer.run(interaction.user.id, () => KINDS[kind].page(target, pages.cardState(interaction.message))), attachments: [] })
            await interaction.followUp({ content: result.receipt ?? result.message, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } })
        } else {
            await interaction.reply({ content: result.receipt ?? result.message, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } })
        }
    },
}
