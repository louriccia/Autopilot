const { navigate } = require('../respond.js')
const data = require('../swgr/data.js')
const pages = require('../swgr/pages.js')

// A tour board's character / vehicle filter (pages.filterRow): tourfilter_<kind>_<target>_<run>_<character>_<vehicle>,
// the value character:<id> or vehicle:<id> ('all' clears it); the rest of the view is kept
const PAGES = { tour: [data.tour, pages.tourInfo], mprace: [data.tourRace, pages.mpRaceInfo] }
module.exports = {
    name: 'tourfilter',
    async execute({ interaction, args } = {}) {
        const [kind, target, runs, character, vehicle] = args
        const [item, page] = PAGES[kind] ?? []
        if (!item?.(target)) return
        const [field, value] = (interaction.values?.[0] ?? '').split(':')
        const view = { runs, character, vehicle }
        if (field == 'character' || field == 'vehicle') view[field] = value
        await navigate(interaction, page(target, view))
    }
}
