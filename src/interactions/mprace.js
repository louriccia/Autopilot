const { navigate } = require('../respond.js')
const { mpRaceInfo } = require('../swgr/pages.js')

// One race of a tour's board (data.tourRaces): the "mprace" select (value = race id) or mprace_<id> buttons (View board)
module.exports = {
    name: 'mprace',
    async execute({ interaction, args } = {}) {
        await navigate(interaction, mpRaceInfo(interaction.values?.[0] ?? args[0]))
    }
}
