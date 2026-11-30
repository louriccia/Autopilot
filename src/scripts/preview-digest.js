// Post a weekly digest (src/digest.js) to the test channel (TEST_CHANNEL_ID), without pinning or marking it posted.
//   node src/scripts/preview-digest.js            last week
//   node src/scripts/preview-digest.js 2          two weeks ago (0: this week so far)
//   node src/scripts/preview-digest.js --replace  redraw the live bot's last posted digest (digest/last) in place
require('dotenv').config({ path: __dirname + '/../../.env' })
const { Client, GatewayIntentBits, Events } = require('discord.js')
const { test_channel } = require('../data/discord/channel.js')
const { database } = require('../firebase.js')
const records = require('../records.js')
const credits = require('../credits.js')
const digest = require('../digest.js')

const replace = process.argv.includes('--replace')
if (!test_channel && !replace) {
    console.error('Set TEST_CHANNEL_ID in .env first.')
    process.exit(1)
}
const weeksAgo = Number(process.argv.slice(2).find(a => !a.startsWith('--')) ?? 1)
const client = new Client({ intents: [GatewayIntentBits.Guilds] })
client.once(Events.ClientReady, async () => {
    try {
        records.listen()
        credits.listen()
        while (!records.loaded()) await new Promise(r => setTimeout(r, 200))
        await new Promise(r => setTimeout(r, 2000))  // the ledger and bounties
        if (replace) {
            const last = (await database.ref('digest/last').get()).val()
            const message = last?.message && await client.channels.fetch(last.channel).then(c => c.messages.fetch(last.message)).catch(() => null)
            if (!message) throw new Error('No live digest to replace.')
            // `attachments: []` drops images a card redrawn over it left behind
            await message.edit({ ...await digest.build(last.week, message.guild), attachments: [] })
            console.log(`Replaced the digest for the week of ${new Date(last.week).toISOString().slice(0, 10)}: ${message.url}`)
        } else {
            const start = digest.weekOf(Date.now()) - weeksAgo * 7 * 24 * 60 * 60 * 1000
            const message = await digest.post(client, start, test_channel)
            console.log(message ? 'Posted the digest.' : 'Nothing was raced that week.')
        }
    } catch (error) {
        console.error(error)
        process.exitCode = 1
    }
    client.destroy()
    process.exit()
})
client.login(process.env.token)
