const { SlashCommandBuilder } = require('discord.js');
const data = require('../swgr/data.js')
const { tourInfo, mpRaceInfo } = require('../swgr/pages.js')

// A multiplayer tour's final (its board), or one of the races its stops draw (race: autocomplete, the tour's races)
module.exports = {
    data: new SlashCommandBuilder()
        .setName('tour')
        .setDescription("a multiplayer tour's leaderboards: its final race, or any race on the way")
        .addStringOption(option =>
            option.setName('name')
                .setDescription('the tour')
                .setRequired(true)
                .addChoices(...data.tours.map(t => ({ name: t.name, value: t.id })))
        )
        .addStringOption(option => option.setName('race').setDescription('a race on the way (default: the final)').setAutocomplete(true)),
    async execute({ interaction } = {}) {
        const tour = interaction.options.getString('name'), race = interaction.options.getString('race')
        // a picked race, else the first of the tour's races whose name starts with what was typed
        const hit = race && (data.tourRace(race) ?? data.tourRaces.find(r => r.tour == tour && r.name.toLowerCase().startsWith(race.toLowerCase())))
        await interaction.reply(hit ? mpRaceInfo(hit.id) : tourInfo(tour))
    },
    async autocomplete(interaction) {
        const tour = interaction.options.getString('name')
        const races = data.tourRaces.filter(r => !tour || r.tour == tour).map(r => ({ ...r, planet: data.planet(r.planet).name }))
        await interaction.respond(data.search(races, interaction.options.getFocused(), r => `${r.name} (${r.planet})`))
    },
}
