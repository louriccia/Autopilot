const { navigate } = require('../respond.js')
const { mpStopInfo, tourInfo } = require('../swgr/pages.js')

// The multiplayer boards' stops menu (pages.stopSelect): <tour>:<planet> opens that stop's races, <tour>:final the tour's
// final; also mpstop_<tour>_<planet> buttons
module.exports = {
    name: 'mpstop',
    async execute({ interaction, args } = {}) {
        const [tour, planet] = interaction.values?.[0]?.split(':') ?? args
        await navigate(interaction, planet == 'final' ? tourInfo(tour) : mpStopInfo(tour, planet))
    }
}
