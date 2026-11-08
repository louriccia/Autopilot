const { navigate } = require('../respond.js')
const data = require('../swgr/data.js')
const pages = require('../swgr/pages.js')

// A tour board's view (pages.runsRow): runs_<kind>_<target>_<all | podium | underdog> redraws the card with those runs
const PAGES = { tour: [data.tour, pages.tourInfo], mprace: [data.tourRace, pages.mpRaceInfo] }
module.exports = {
    name: 'runs',
    async execute({ interaction, args } = {}) {
        const [kind, target, view] = args
        const [item, page] = PAGES[kind] ?? []
        if (!item?.(target)) return
        await navigate(interaction, page(target, { runs: view == 'all' ? null : view }))
    }
}
