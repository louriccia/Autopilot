const { navigate } = require('../respond.js')
const data = require('../swgr/data.js')
const pages = require('../swgr/pages.js')

// A tour board's view (pages.runsRow): runs_<kind>_<target>_<all | podium | underdog>_<character | all>_<vehicle | all>
// redraws the card with those runs (older cards' buttons end at the run)
const PAGES = { tour: [data.tour, pages.tourInfo], mprace: [data.tourRace, pages.mpRaceInfo] }
module.exports = {
    name: 'runs',
    async execute({ interaction, args } = {}) {
        const [kind, target, runs, character, vehicle] = args
        const [item, page] = PAGES[kind] ?? []
        if (!item?.(target)) return
        await navigate(interaction, page(target, { runs, character, vehicle }))
    }
}
