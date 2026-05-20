const fs = require('fs');

const path = require('path');

const Discord = require('discord.js-selfbot-v13');

const { Rainlink, Library } = require('rainlink');

const config = require('./config/config');



const {

  checkPlayerState,

  activeTrackMonitors,

  lastKnownStates,

  startTrackMonitor,

  stopTrackMonitor

} = require('./utils/trackMonitor');

const { triggerAutoplay, autoplayStatus } = require('./utils/autoplay');
const WebServer = require('./utils/webServer');

const webServer = new WebServer();
webServer.start(5000);

const crashLogPath = path.join(process.cwd(), 'crash.log');
function logCrash(msg) {
  const timestamp = new Date().toISOString();
  fs.appendFileSync(crashLogPath, `[${timestamp}] ${msg}\n`);
  console.error(msg);
}

/* 🔥 LOAD TOKENS FROM tokens.txt */
// In pkg, process.cwd() is where the EXE is. __dirname is the snapshot.
// We want to favor tokens.txt sitting beside the EXE.
let tokenPath = path.join(process.cwd(), 'tokens.txt');
if (!fs.existsSync(tokenPath)) {
  tokenPath = path.join(__dirname, 'tokens.txt');
}

if (!fs.existsSync(tokenPath)) {
  const errorMsg = '[SYSTEM] FATAL: tokens.txt not found beside the EXE or in snapshot.';
  logCrash(errorMsg);
  console.log('\nPress any key to exit...');
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', process.exit.bind(process, 1));
} else {
  try {
    const tokens = fs.readFileSync(tokenPath, 'utf8')
      .split(/\r?\n/)
      .map(t => t.trim())
      .filter(Boolean);

    console.log(`[SYSTEM] Loaded ${tokens.length} tokens from: ${tokenPath}`);
    if (tokens.length === 0) {
      logCrash('[SYSTEM] WARNING: tokens.txt is empty.');
    }

    /* 🔥 GLOBAL BOTS ARRAY */

    global.bots = [];

    /* 🔁 START CLIENTS */

    tokens.forEach((token, index) => {

      console.log(`[SYSTEM] Preparing client ${index} (Waiting for Web Panel start command)`);

      const client = new Discord.Client({

        readyStatus: false,

        checkUpdate: false,

        partials: ['CHANNEL', 'MESSAGE']

      });

      const rainlink = new Rainlink({

        library: new Library.DiscordJS(client),

        nodes: config.nodes

      });

      global.bots.push({ client, rainlink, token, index });

      initializeClient(client, rainlink, token, index);

    });

    /* 🔧 CLIENT SETUP */

    function initializeClient(client, rainlink, token, index) {

      client.config = config;

      /* ✅ READY EVENT + RPC */

      client.on('ready', async () => {
        console.log(`[Client ${index}] Logged in as ${client.user.tag}`);

        try {
          await client.user.setPresence({ activities: [], status: 'online' });
        } catch (e) { }

        startGlobalMonitor(rainlink, token, index);
      });

      /* 💬 WEB PANEL ONLY */
      // Terminal commands removed as per user request to be fully web-based.

      /* 🎵 RAINLINK EVENTS */

      rainlink.on('trackStart', (player, track) => {
        console.log(`[Client ${index}] [RAINLINK] Track Start: ${track.title}`);

        startTrackMonitor(

          player,

          track,

          token,

          rainlink,

          index,

          activeTrackMonitors

        );

      });

      rainlink.on('trackException', (player, track, exception) => {
        console.error(`[Client ${index}] [RAINLINK] Track Exception for ${track.title} in Guild ${player.guildId}:`, exception);
        console.error(`[Client ${index}] Exception details:`, JSON.stringify(exception, null, 2));
      });

      rainlink.on('trackStuck', (player, track, threshold) => {
        console.warn(`[Client ${index}] [RAINLINK] Track Stuck for ${track.title} in Guild ${player.guildId}! Threshold: ${threshold}`);
      });

      rainlink.on('playerUpdate', (player) => {
        // console.log(`[Client ${index}] [RAINLINK] Player Position: ${player.position}ms`);
      });

      rainlink.on('trackEnd', (player) => {

        stopTrackMonitor(

          `${token}-${player.guildId}`,

          activeTrackMonitors

        );

      });

      rainlink.on('queueEnd', (player) => {

        const key = `${token}-${player.guildId}`;

        if (!autoplayStatus.get(key)) return;

        const last = player.queue.previous;

        if (!last?.identifier) return;

        triggerAutoplay(

          key,

          player,

          last,

          rainlink,

          token,

          client,

          index

        ).catch(() => { });

      });

      rainlink.on('nodeConnect', (node) => {

        console.log(

          `[Client ${index}] Lavalink node connected: ${node.options.name}`

        );

      });

      rainlink.on('nodeError', (node, error) => {

        console.error(

          `[Client ${index}] Lavalink node error:`,

          error.message

        );

      });

    }

  } catch (err) {
    logCrash(`[SYSTEM] FATAL ERROR during token loading or client init: ${err.message}\n${err.stack}`);
    console.log('\nPress any key to exit...');
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', process.exit.bind(process, 1));
  }
}

process.on('unhandledRejection', (reason, promise) => {
  logCrash(`[SYSTEM] Unhandled Rejection at: ${promise} reason: ${reason}`);
});

process.on('uncaughtException', (err, origin) => {
  logCrash(`[SYSTEM] Uncaught Exception: ${err.message}\n${err.stack}`);
});


/* 🔄 GLOBAL PLAYER MONITOR */

function startGlobalMonitor(rainlink, token, index) {

  setInterval(() => {

    try {

      const players = rainlink.players.collection;

      if (!players?.size) return;

      players.forEach((player, guildId) => {

        checkPlayerState(

          player,

          guildId,

          token,

          rainlink,

          index

        );

      });

    } catch { }

  }, 2000);

}