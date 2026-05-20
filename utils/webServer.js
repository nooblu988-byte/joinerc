const express = require('express');
const multer = require('multer');
const cors = require('cors');
const WebSocket = require('ws');
const { PassThrough } = require('stream');
const path = require('path');
const axios = require('axios');
const fs = require('fs');
const ytSearch = require('yt-search');
const config = require('../config/config');
const OWNER_ID = config.allowedUserIds[0];
const CaptchaSolver = require('./captchaSolver');
const { exec } = require('child_process');

const getRainlinkPlayers = (rainlink) => {
    if (!rainlink || !rainlink.players) return [];
    if (rainlink.players.collection) return [...rainlink.players.collection.values()];
    if (Array.isArray(rainlink.players.values)) return rainlink.players.values;
    if (typeof rainlink.players.values === 'function') return [...rainlink.players.values()];
    return [];
};

class WebServer {
    constructor() {
        this.app = express();
        this.app.use(require('cors')());
        this.app.use(express.json());

        // Configure Multer for Audio Uploads
        const storage = multer.diskStorage({
            destination: (req, file, cb) => {
                const dir = path.join(process.cwd(), 'audios');
                if (!fs.existsSync(dir)) fs.mkdirSync(dir);
                cb(null, dir);
            },
            filename: (req, file, cb) => {
                cb(null, Date.now() + '-' + file.originalname);
            }
        });
        this.upload = multer({ storage });

        // Serve static files
        this.app.use(express.static(path.join(__dirname, '..', 'public')));

        this.app.get('/', (req, res) => {
            res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
        });

        // Logging interceptor
        this.logs = [];
        const originalLog = console.log;
        const originalError = console.error;

        const interceptLog = (type, ...args) => {
            const msg = args.map(a => {
                if (a instanceof Error) {
                    return `${a.name}: ${a.message}\n${a.stack}`;
                }
                return typeof a === 'object' ? JSON.stringify(a) : String(a);
            }).join(' ');
            const timestamp = new Date().toLocaleTimeString();
            const color = type === 'error' ? '#ff4a4a' : '#00ff88';
            this.logs.push(`<div style="color:${color}">[${timestamp}] ${msg}</div>`);
            if (this.logs.length > 200) this.logs.shift(); // Keep last 200 logs
        };

        console.log = (...args) => {
            interceptLog('info', ...args);
            originalLog(...args);
        };
        console.error = (...args) => {
            interceptLog('error', ...args);
            originalError(...args);
        };

        this.followOwnerEnabled = false;
        // Log all web traffic to console (so it appears in the Terminal)
        this.app.use((req, res, next) => {
            if (req.url !== '/api/logs' && req.url !== '/api/stats' && req.url !== '/api/follow/status' && req.url !== '/api/mic/stream') {
                console.log(`[Web API] ${req.method} ${req.url}`);
            }
            next();
        });

        this.setupRoutes();
    }

    start(port) {
        this.port = port;
        const server = this.app.listen(port, () => {
            console.log(`[Web] Dashboard running at http://localhost:${port}`);

            // Auto-open browser
            const url = `http://localhost:${port}`;
            const startCmd = process.platform == 'darwin' ? 'open' : process.platform == 'win32' ? 'start' : 'xdg-open';
            exec(`${startCmd} ${url}`, (err) => {
                if (err) console.log(`[Web] Could not auto-open browser: ${err.message}`);
                else console.log(`[Web] Dashboard automatically opened in default browser.`);
            });
        });
    }

    getRandomLine(filename, defaultArray) {
        try {
            const filePath = path.join(process.cwd(), filename);
            if (!fs.existsSync(filePath)) return defaultArray[Math.floor(Math.random() * defaultArray.length)];
            const content = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(line => line.trim().length > 0);
            if (content.length === 0) return defaultArray[Math.floor(Math.random() * defaultArray.length)];
            return content[Math.floor(Math.random() * content.length)];
        } catch (e) {
            console.error(`[Web] Error reading random line from ${filename}:`, e.message);
            return defaultArray[Math.floor(Math.random() * defaultArray.length)];
        }
    }

    async applyFilterToPlayer(p, filter) {
        if (!p) return;
        try {
            if (filter === 'clear') {
                await p.setFilter({});
            } else if (filter === 'bassboost') {
                await p.setFilter({
                    equalizer: [
                        { band: 0, gain: 0.20 },
                        { band: 1, gain: 0.15 },
                        { band: 2, gain: 0.10 }
                    ]
                });
            } else if (filter === 'nightcore') {
                await p.setFilter({ timescale: { speed: 1.15, pitch: 1.15 } });
            } else if (filter === 'vaporwave') {
                await p.setFilter({ timescale: { speed: 0.85, pitch: 0.85 } });
            } else if (filter === 'clearhigh') {
                await p.setFilter({
                    equalizer: [
                        { band: 0, gain: 0.15 },
                        { band: 1, gain: 0.10 },
                        { band: 2, gain: 0.05 },
                        { band: 3, gain: -0.05 },
                        { band: 4, gain: -1.0 },
                        { band: 5, gain: -0.05 },
                        { band: 6, gain: 0.05 },
                        { band: 7, gain: 0.10 },
                        { band: 8, gain: 0.15 },
                        { band: 9, gain: 0.20 },
                        { band: 10, gain: 0.25 },
                        { band: 11, gain: 0.30 },
                        { band: 12, gain: 0.35 },
                        { band: 13, gain: 0.40 }
                    ]
                });
            }
        } catch (e) {
            console.error(`[Web] Error applying filter ${filter}:`, e.message);
        }
    }

    handleLockedToken(bot, context) {
        console.log(`[Web] ⚠️ LOCKED TOKEN Detected (Bot ${bot.index}) during ${context}: Phone/Email Verification Required.`);
        const lockedPath = path.join(process.cwd(), 'locked.txt');
        const validPath = path.join(process.cwd(), 'valid.txt');

        try {
            // Append to locked.txt
            let lockedTokens = [];
            if (fs.existsSync(lockedPath)) {
                lockedTokens = fs.readFileSync(lockedPath, 'utf8').split(/\r?\n/).filter(l => l.trim().length > 0);
            }
            if (!lockedTokens.includes(bot.token)) {
                lockedTokens.push(bot.token);
                fs.writeFileSync(lockedPath, lockedTokens.join('\n'));
            }
        } catch (err) {
            console.error(`[Web] Error handling locked token for Bot ${bot.index}:`, err.message);
        }
    }

    setupRoutes() {
        const delay = ms => new Promise(res => setTimeout(res, ms));

        // API Stats
        this.app.get('/api/stats', (req, res) => {
            let onlineBots = 0;
            let guildsCount = 0;
            let botsInfo = [];

            if (global.bots) {
                global.bots.forEach(b => {
                    const isReady = b.client?.user?.id && b.client.isReady();
                    if (isReady) {
                        onlineBots++;
                        guildsCount += b.client.guilds.cache.size;
                    }
                    botsInfo.push({
                        index: b.index,
                        tag: isReady ? b.client.user.tag : `Bot ${b.index} (Offline)`,
                        online: isReady
                    });
                });
            }

            res.json({
                total_tokens: global.bots ? global.bots.length : 0,
                online_bots: onlineBots,
                guilds: guildsCount,
                bots: botsInfo
            });
        });

        // Logs
        this.app.get('/api/logs', (req, res) => {
            res.json({ logs: this.logs });
        });

        // Master Controls
        this.app.post('/api/start', (req, res) => {
            const { targetBot, targetBots } = req.body;
            console.log(`[Web] Master Start: targetBot=${targetBot}, targetBots=${targetBots ? targetBots.length : 'null'}`);
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                targets.forEach((b) => {
                    if (!b.client.isReady()) {
                        b.client.login(b.token)
                            .then(() => {
                                console.log(`[Web] ${b.client.user.tag} started and presence cleared.`);
                            })
                            .catch(e => console.error(`[Web] Start Error:`, e.message));
                    }
                });
            }
            res.json({ status: 'success', message: 'Bots starting...' });
        });

        this.app.post('/api/stop', async (req, res) => {
            const { targetBot, targetBots } = req.body;
            console.log(`[Web] Master Stop: targetBot=${targetBot}, targetBots=${targetBots ? targetBots.length : 'null'}`);
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                const promises = targets.map(async b => {
                    if (b.client.isReady()) {
                        try {
                            // Clear presence to ensure it shows as offline
                            await b.client.user.setPresence({ activities: [], status: 'offline' });
                            b.client.destroy();
                        } catch (e) { }
                    }
                });
                await Promise.all(promises);
            }
            res.json({ status: 'success', message: 'Bots stopped and presence cleared.' });
        });

        this.app.post('/api/music/disconnect', async (req, res) => {
            const { targetBot } = req.body;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }

                const speed = req.body.speed || 'safe';

                if (speed === 'fast') {
                    // Parallel Disconnect
                    const disconnectPromises = targets.map(async (b) => {
                        try {
                            const players = getRainlinkPlayers(b.rainlink);
                            if (players.length > 0) {
                                for (const player of players) await player.destroy();
                            } else {
                                for (const [guildId, guild] of b.client.guilds.cache) {
                                    if (guild.me && guild.me.voice.channelId) await guild.me.voice.disconnect();
                                }
                            }
                        } catch (e) { }
                    });
                    await Promise.all(disconnectPromises);
                } else {
                    // Sequential Disconnect (Safe)
                    for (const b of targets) {
                        try {
                            const players = getRainlinkPlayers(b.rainlink);
                            if (players.length > 0) {
                                for (const player of players) await player.destroy();
                            } else {
                                for (const [guildId, guild] of b.client.guilds.cache) {
                                    if (guild.me && guild.me.voice.channelId) {
                                        try { await guild.me.voice.disconnect(); } catch (err) { }
                                    }
                                }
                            }
                            await delay(1500);
                        } catch (e) { }
                    }
                }
            }
            res.json({ status: 'success', message: targetBot && targetBot !== 'all' ? `Bot ${targetBot} disconnected from voice.` : `All bots disconnected from voice.` });
        });

        this.app.post('/api/tokens/guilds', async (req, res) => {
            const { targetBot } = req.body;
            let results = [];
            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
            }

            for (const b of targets) {
                if (!b.client?.isReady()) {
                    results.push({ bot: b.index, status: 'offline', guilds: [] });
                    continue;
                }
                const guilds = b.client.guilds.cache.map(g => ({ name: g.name, id: g.id }));
                results.push({ bot: b.index, status: 'online', guilds });
            }
            res.json({ status: 'success', results });
        });

        this.app.post('/api/tokens/check-validity', async (req, res) => {
            let valid = 0; let invalid = 0; let locked = 0;
            let validTokens = [];
            let invalidTokens = [];
            let lockedTokens = [];
            let invalidData = [];
            let lockedData = [];

            if (!global.bots) return res.json({ status: 'error' });

            console.log(`[Web] Starting token validity check for ${global.bots.length} tokens (Parallel mode)...`);

            const checkPromises = global.bots.map(async (bot) => {
                try {
                    const r = await axios.get('https://discord.com/api/v9/users/@me', {
                        headers: { Authorization: bot.token },
                        timeout: 5000
                    });
                    if (r.status === 200) return { type: 'valid', token: bot.token };
                    return { type: 'invalid', token: bot.token };
                } catch (e) {
                    const status = e.response?.status;
                    if (status === 403) {
                        console.log(`[Web] ⚠️ Locked Token (Bot ${bot.index}): Phone/Email verification required.`);
                        return { type: 'locked', token: bot.token };
                    }
                    return { type: 'invalid', token: bot.token };
                }
            });

            const results = await Promise.all(checkPromises);
            for (const r of results) {
                if (r.type === 'valid') { valid++; validTokens.push(r.token); }
                else if (r.type === 'locked') { locked++; lockedTokens.push(r.token); }
                else { invalid++; invalidTokens.push(r.token); }
            }

            // Step 2: For each invalid/locked token, try to fetch the username
            const config = require('../config/config');
            const helperToken = config.lookupToken || (validTokens.length > 0 ? validTokens[0] : null);
            const isBotToken = !!config.lookupToken;

            const processTokens = async (tokensList, dataArray, label) => {
                const lookupPromises = tokensList.map(async (token) => {
                    let usernameStr = "Unknown User";
                    let userId = "Unknown ID";
                    try {
                        userId = Buffer.from(token.split('.')[0], 'base64').toString();
                        if (/^\d{17,19}$/.test(userId) && helperToken) {
                            try {
                                const authHeader = isBotToken ? `Bot ${helperToken}` : helperToken;
                                const userRes = await axios.get(`https://discord.com/api/v9/users/${userId}`, {
                                    headers: { Authorization: authHeader },
                                    timeout: 5000
                                });
                                if (userRes.data && userRes.data.username) {
                                    usernameStr = `${userRes.data.username}#${userRes.data.discriminator || '0'}`;
                                    if (userRes.data.global_name) usernameStr += ` (${userRes.data.global_name})`;
                                }
                            } catch (err) { }
                        }
                    } catch (err) { }
                    console.log(`[Web] ${label}: ${usernameStr} | ID: ${userId}`);
                    return `${token} | ${usernameStr} (${userId})`;
                });
                const resolvedLookups = await Promise.all(lookupPromises);
                dataArray.push(...resolvedLookups);
            };

            await processTokens(invalidTokens, invalidData, "❌ Invalid");
            await processTokens(lockedTokens, lockedData, "⚠️ Locked");

            // Save to files
            if (validTokens.length > 0) fs.writeFileSync(path.join(__dirname, '..', 'valid.txt'), validTokens.join('\n'));
            if (invalidData.length > 0) fs.writeFileSync(path.join(__dirname, '..', 'invalid.txt'), invalidData.join('\n'));
            if (lockedTokens.length > 0) fs.writeFileSync(path.join(__dirname, '..', 'locked.txt'), lockedTokens.join('\n'));

            res.json({ status: 'success', data: { valid, invalid, locked } });
        });

        this.app.post('/api/profile/humanize', async (req, res) => {
            const { targetBot } = req.body;
            console.log(`[Web] Humanize started (Target: ${targetBot})`);

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index == targetBot);
            }

            const defaultNames = ["VEROX", "VeroX", "VEROX CHEATS", "Control", "Night", "Nova", "Cipher", "Spectre", "Zenith", "Pulse"];
            const defaultBios = ["VEROX CHEATS SELF BOT", "Control Hub", "Always Active", "Vibes only", "Chilling", "Living Life", "Music Mode", "Online", "No DMs"];
            const defaultProns = ["he/him", "they/them", "it/its", "she/her"];
            const defaultStatuses = ["Listening to music", "VEROX CHEATS SELF BOT", "Active 24/7", "Don't DM", "Vibing"];

            for (const b of targets) {
                try {
                    const name = this.getRandomLine('names.txt', defaultNames);
                    const bio = this.getRandomLine('bio.txt', defaultBios);
                    const pron = this.getRandomLine('pronouns.txt', defaultProns);
                    const status = this.getRandomLine('randomstatus.txt', defaultStatuses);

                    // Update Bio & Pronouns
                    await axios.patch('https://discord.com/api/v9/users/@me/profile', { bio, pronouns: pron }, {
                        headers: { Authorization: b.token, 'Content-Type': 'application/json' }
                    }).catch(() => { });

                    // Update Name
                    await axios.patch('https://discord.com/api/v9/users/@me', { global_name: name }, {
                        headers: { Authorization: b.token, 'Content-Type': 'application/json' }
                    }).catch(() => { });

                    // Update Status
                    await axios.patch('https://discord.com/api/v9/users/@me/settings', {
                        custom_status: { text: status }
                    }, {
                        headers: { Authorization: b.token, 'Content-Type': 'application/json' }
                    }).catch(() => { });

                    console.log(`[Web] Humanized ${b.client.user?.tag || b.index}`);
                } catch (e) {
                    const status = e.response?.status;
                    const msg = e.response?.data?.message || e.message;
                    if (status === 403 || status === 401 || (status === 400 && String(msg).toLowerCase().includes('verify'))) {
                        this.handleLockedToken(b, 'Humanize');
                    } else {
                        console.error(`[Web] Humanize error for bot ${b.index}:`, msg);
                    }
                }
                await new Promise(r => setTimeout(r, 2000));
            }
            res.json({ status: 'success', message: 'Humanization completed.' });
        });

        this.app.get('/api/tokens/extract', async (req, res) => {
            let extracted = [];

            if (!global.bots) return res.json({ status: 'error', message: 'No bots loaded.' });

            for (const bot of global.bots) {
                try {
                    const r = await axios.get('https://discord.com/api/v9/users/@me', {
                        headers: { Authorization: bot.token }
                    });
                    if (r.status === 200) {
                        const email = r.data.email || 'NoEmail';
                        extracted.push(`${email}:9711926400:${bot.token}`);
                        console.log(`[Web] Extracted info: ${email}`);
                    }
                } catch (e) {
                    console.error(`[Web] Extract info failed for bot ${bot.index}: ${e.message}`);
                }
            }

            if (extracted.length > 0) {
                fs.writeFileSync(path.join(__dirname, '..', 'tokeninfo.txt'), extracted.join('\n'));
                res.json({ status: 'success', message: `Extracted ${extracted.length} tokens to tokeninfo.txt.` });
            } else {
                res.json({ status: 'error', message: 'No tokens could be extracted.' });
            }
        });

        this.app.post('/api/tokens/auto-recover', async (req, res) => {
            console.log(`[Web] Starting Auto-Recover...`);
            let recovered = [];
            const infoPath = path.join(__dirname, '..', 'tokeninfo.txt');

            if (!fs.existsSync(infoPath)) {
                return res.json({ status: 'error', message: 'No tokeninfo.txt found. Please Extract Info first.' });
            }

            const lines = fs.readFileSync(infoPath, 'utf8').split(/\r?\n/).filter(l => l.trim().length > 0);
            if (lines.length === 0) return res.json({ status: 'error', message: 'tokeninfo.txt is empty.' });

            res.json({ status: 'success', message: 'Auto-recover process started in the background. Check terminal for live logs.' });

            for (const line of lines) {
                const parts = line.split(':');
                if (parts.length < 2) continue;

                const email = parts[0];
                const password = parts[1] || '9711926400';
                const oldToken = parts[2] || 'unknown';

                try {
                    console.log(`[Web] Attempting to login for ${email}`);
                    const payload = {
                        login: email,
                        password: password,
                        undelete: false,
                        login_source: null,
                        gift_code_sku_id: null
                    };

                    const headers = {
                        'Content-Type': 'application/json',
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                        'X-Super-Properties': Buffer.from(JSON.stringify({
                            "os": "Windows", "browser": "Chrome", "device": "", "system_locale": "en-US", "browser_user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", "browser_version": "120.0.0.0", "os_version": "10", "referrer": "", "referring_domain": "", "release_channel": "stable", "client_build_number": 255000, "client_event_source": null
                        })).toString('base64')
                    };

                    const loginRes = await axios.post('https://discord.com/api/v9/auth/login', payload, {
                        headers, validateStatus: () => true
                    });

                    let freshToken = null;

                    if (loginRes.status === 200 && loginRes.data.token) {
                        console.log(`[Web] ✅ Successfully logged in: ${email}`);
                        freshToken = loginRes.data.token;
                    } else if (loginRes.data && loginRes.data.captcha_key) {
                        console.log(`[Web] ⚠️ Captcha required for ${email} (${loginRes.data.captcha_service}). Solving...`);

                        const config = require('../config/config');
                        if (config.openRouterKey) {
                            const captchaToken = await CaptchaSolver.getFullToken(
                                loginRes.data.captcha_sitekey,
                                loginRes.data.captcha_rqdata,
                                config.openRouterKey
                            );

                            if (captchaToken) {
                                console.log(`[Web] Captcha solved. Retrying login for ${email}...`);
                                const retryRes = await axios.post('https://discord.com/api/v9/auth/login', {
                                    ...payload,
                                    captcha_key: captchaToken,
                                    captcha_rqtoken: loginRes.data.captcha_rqtoken
                                }, { headers, validateStatus: () => true });

                                if (retryRes.status === 200 && retryRes.data.token) {
                                    console.log(`[Web] ✅ Successfully logged in after captcha: ${email}`);
                                    freshToken = retryRes.data.token;
                                } else if (retryRes.data && retryRes.data.token) {
                                    console.log(`[Web] ❌ Login failed after captcha for ${email}: Requires 2FA or Email Verify (Token: ${retryRes.data.token ? 'MFA_Pending' : 'Unknown'})`);
                                } else {
                                    console.log(`[Web] ❌ Login failed after captcha for ${email}: ${retryRes.data?.message || 'Unknown Error'}`);
                                }
                            } else {
                                console.log(`[Web] ❌ Failed to solve captcha for ${email}`);
                            }
                        } else {
                            console.log(`[Web] ❌ Cannot solve login captcha for ${email}: OpenRouter API key missing.`);
                        }
                    } else {
                        console.log(`[Web] ❌ Login failed for ${email}: ${loginRes.data?.message || loginRes.status}`);
                    }

                    // Perform Password Change if login succeeded
                    if (freshToken) {
                        const newPassword = `VEROX@${Math.floor(Math.random() * 99999)}`;
                        console.log(`[Web] 🔄 Attempting to change password for ${email}...`);

                        const pwRes = await axios.patch('https://discord.com/api/v9/users/@me', {
                            password: password,
                            new_password: newPassword
                        }, {
                            headers: { ...headers, Authorization: freshToken },
                            validateStatus: () => true
                        });

                        if (pwRes.status === 200 && pwRes.data.token) {
                            console.log(`[Web] ✅ Password changed successfully for ${email}. New Token generated.`);
                            recovered.push(`${email}:${newPassword}:${pwRes.data.token}`);
                        } else {
                            console.log(`[Web] ⚠️ Password change failed: ${pwRes.data?.message}. Keeping newly logged in token.`);
                            recovered.push(`${email}:${password}:${freshToken}`);
                        }
                    }
                } catch (e) {
                    console.error(`[Web] Auto-recover crash for ${email}:`, e.message);
                }

                await new Promise(r => setTimeout(r, 2000));
            }

            if (recovered.length > 0) {
                const savePath = path.join(__dirname, '..', `tokensrecovered_${Date.now()}.txt`);
                fs.writeFileSync(savePath, recovered.join('\n'));
                console.log(`[Web] 🎉 Finished Auto-Recover! Saved ${recovered.length} tokens to ${savePath}`);
            } else {
                console.log(`[Web] 🛑 Auto-Recover finished. Zero tokens were successfully recovered.`);
            }
        });

        // Music Controls
        this.app.post('/api/music/join', async (req, res) => {
            const { type, channel_id, deaf, mute, targetBot } = req.body;
            console.log(`[Web] Join command: ${type} ${channel_id || ''} (Deaf: ${deaf}, Mute: ${mute}, Target: ${targetBot || 'all'})`);

            const OWNER_ID = "1446136028980056123";
            let targetMetadata = null;

            // Fetch metadata once for efficiency
            const botsToSearch = (targetBot && targetBot !== 'all')
                ? global.bots.filter(b => b.index == targetBot && b.client.isReady())
                : global.bots.filter(b => b.client.isReady());

            if (botsToSearch.length === 0) return res.json({ status: 'error', message: 'No target bots are ready' });

            if (type === 'owner') {
                const result = await Promise.all(botsToSearch.map(async (b) => {
                    for (const g of b.client.guilds.cache.values()) {
                        const vs = g.voiceStates.cache.get(OWNER_ID);
                        if (vs && vs.channelId) return { id: vs.channelId, guildId: g.id, shardId: g.shardId || 0, textId: g.channels.cache.filter(c => c.isText()).first()?.id };
                    }
                    return null;
                }));
                targetMetadata = result.find(r => r !== null);
            } else if (type === 'id' && channel_id) {
                for (const b of botsToSearch) {
                    try {
                        const channel = await b.client.channels.fetch(channel_id);
                        if (channel && channel.isVoice()) {
                            targetMetadata = {
                                id: channel.id,
                                guildId: channel.guild.id,
                                shardId: channel.guild.shardId || 0,
                                textId: channel.guild.channels.cache.filter(c => c.isText()).first()?.id
                            };
                            break;
                        }
                    } catch (e) { }
                }
            }

            if (targetMetadata) {
                let joined = 0;
                let failed = 0;

                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }

                const speed = req.body.speed || 'safe';

                if (speed === 'fast') {
                    // Parallel Join (Turant)
                    const joinPromises = targets.map(async (b) => {
                        if (!b.client.isReady()) return;
                        try {
                            await b.rainlink.create({
                                guildId: targetMetadata.guildId,
                                voiceId: targetMetadata.id,
                                textId: targetMetadata.textId,
                                shardId: 0,
                                deaf: deaf !== undefined ? deaf : true,
                                mute: mute !== undefined ? mute : false
                            });
                            joined++;
                        } catch (e) {
                            console.error(`[Web] Join error for bot ${b.index}:`, e.message);
                            failed++;
                        }
                    });
                    await Promise.all(joinPromises);
                } else {
                    // Sequential Join (Safe/Dhere)
                    for (const b of targets) {
                        if (!b.client.isReady()) continue;
                        try {
                            await b.rainlink.create({
                                guildId: targetMetadata.guildId,
                                voiceId: targetMetadata.id,
                                textId: targetMetadata.textId,
                                shardId: 0,
                                deaf: deaf !== undefined ? deaf : true,
                                mute: mute !== undefined ? mute : false
                            });
                            joined++;
                            await delay(delayMs);
                        } catch (e) {
                            console.error(`[Web] Join error for bot ${b.index}:`, e.message);
                            failed++;
                        }
                    }
                }

                console.log(`[Web] Join summary: ${joined} joined, ${failed} failed. Target: ${targetBot || 'all'}`);
            } else {
                console.log(`[Web] Join failed: targetMetadata is null (Target channel not found or not voice)`);
            }

            res.json({ status: 'success', message: `Bots attempted to join ${type}` });
        });

        this.app.post('/api/music/play', async (req, res) => {
            const { query, targetBot, targetBots } = req.body;
            console.log(`[Web] Play request: ${query} (Target: ${targetBots ? targetBots.join(',') : (targetBot || 'all')})`);

            if (!global.bots || global.bots.length === 0) {
                console.error('[Web Play Debug] global.bots is empty or undefined.');
                return res.json({ status: 'error', message: 'No bots loaded.' });
            }
            console.log(`[Web Play Debug] Starting mass play. Global bots: ${global.bots.length}`);

            const errors = [];
            let found = 0;

            let targets = global.bots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index == targetBot);
            }

            const readyBots = targets.filter(b => {
                const isReady = b.client.isReady();
                const hasRainlink = !!b.rainlink;
                if (!isReady || !hasRainlink) {
                    console.warn(`[Web Play Debug] Bot ${b.index} (${b.client.user?.tag || 'Unknown'}) skipped. Ready: ${isReady}, Rainlink: ${hasRainlink}`);
                }
                return isReady && hasRainlink;
            });

            if (readyBots.length === 0) {
                console.error(`[Web Play Debug] No ready bots found out of ${targets.length} targets.`);
                return res.json({ status: 'error', message: 'No specified bots are ready or have rainlink active.' });
            }

            // Perform Lavalink Search using ready bots (try multiple if one fails)
            let searchResult = null;
            let currentTrack = null;
            let searchError = null;

            for (const b of readyBots.slice(0, 3)) { // Try first 3 bots for search stability
                try {
                    searchResult = await b.rainlink.search(query);
                    if (!searchResult?.tracks?.length) {
                        try {
                            const ytResult = await ytSearch(query);
                            if (ytResult?.videos?.[0]?.url) {
                                searchResult = await b.rainlink.search(ytResult.videos[0].url);
                            }
                        } catch (e) { }
                    }
                    if (searchResult?.tracks?.length) {
                        currentTrack = searchResult.tracks[0];
                        console.log(`[Web Play Debug] Search successful using Bot ${b.index}.`);
                        break;
                    }
                } catch (e) {
                    searchError = e;
                    console.warn(`[Web Play Debug] Search failed for Bot ${b.index}: ${e.message}`);
                }
            }

            if (!currentTrack) {
                console.error(`[Web Play Debug] Search failed for all attempt bots. Query: ${query}`);
                return res.json({ status: 'error', message: `No tracks found or search failed: ${searchError?.message || 'Unknown error'}` });
            }

            const playPromises = readyBots.map(async b => {
                try {
                    let playerManager = b.rainlink.players;
                    let activePlayers = [];

                    // 1. Get current players or try to recover
                    let currentPlayers = [];
                    if (playerManager.collection) {
                        currentPlayers = [...playerManager.collection.values()];
                    } else if (Array.isArray(playerManager.values)) {
                        currentPlayers = playerManager.values;
                    } else if (typeof playerManager.values === 'function') {
                        currentPlayers = [...playerManager.values()];
                    }

                    if (currentPlayers.length > 0) {
                        activePlayers = currentPlayers;
                        console.log(`[Web Play Debug] Bot ${b.index} has ${activePlayers.length} active players.`);
                    } else {
                        // Recovery: Find if bot is in a VC
                        let activeGuild = null;
                        let activeChannelId = null;

                        b.client.guilds.cache.forEach(g => {
                            const voiceState = g.voiceStates.cache.get(b.client.user.id);
                            if (voiceState && voiceState.channelId) {
                                activeGuild = g;
                                activeChannelId = voiceState.channelId;
                            }
                        });

                        if (activeGuild && activeChannelId) {
                            try {
                                console.log(`[Web Play Debug] Bot ${b.index} in VC (${activeChannelId}) but no player. Recreating...`);
                                const newPlayer = await b.rainlink.create({
                                    guildId: activeGuild.id,
                                    voiceId: activeChannelId,
                                    textId: activeGuild.channels.cache.filter(c => c.isText()).first()?.id,
                                    shardId: 0,
                                    deaf: true,
                                    mute: false
                                });
                                activePlayers = [newPlayer];
                                console.log(`[Web Play Debug] Bot ${b.index} player recreated successfully.`);
                            } catch (e) {
                                console.error(`[Web Play Debug] Player recovery failed for Bot ${b.index}:`, e.message);
                            }
                        } else {
                            console.warn(`[Web Play Debug] Bot ${b.index} is not in any VC and has no players.`);
                        }
                    }

                    if (activePlayers.length === 0) {
                        console.error(`[Web Play Debug] Bot ${b.index} failed to produce active players.`);
                        return;
                    }

                    // 2. Play on all found players using the single global track
                    for (const player of activePlayers) {
                        try {
                            player.queue.add(currentTrack);
                            console.log(`[Web] Bot ${b.index} added track: ${currentTrack.title}`);

                            console.log(`[Web Play Debug] Bot ${b.index} attempting to play in guild ${player.guildId}. Player current state (playing): ${player.playing}`);
                            if (!player.playing) {
                                await player.play().then(() => {
                                    console.log(`[Web Play Debug] Bot ${b.index} play command sent successfully.`);
                                }).catch(err => {
                                    console.error(`[Web Play Debug] Bot ${b.index} play error: ${err.message}`);
                                    errors.push(`Bot ${b.index} play error: ${err.message}`);
                                });
                            } else {
                                console.log(`[Web Play Debug] Bot ${b.index} already playing, track added to queue.`);
                            }
                            found++;
                        } catch (e) {
                            errors.push(`Bot ${b.index} player error: ${e.message}`);
                        }
                    }
                } catch (e) {
                    console.error(`[Web] Unexpected error in play loop for Bot ${b.index}:`, e);
                    errors.push(`Bot ${b.index} fatal error: ${e.message}`);
                }
            });

            await Promise.all(playPromises);

            res.json({
                status: found > 0 ? 'success' : 'error',
                message: found > 0 ? `Successfully queued on ${found} components across ${readyBots.length} bots.` : 'Failed to play on any bots.',
                errors: errors.length > 0 ? errors : null
            });
        });

        this.app.post('/api/music/stop', async (req, res) => {
            const { targetBot } = req.body;
            console.log(`[Web] Stop Music request (Target: ${targetBot || 'all'})`);
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            // Clear queue first so trackEnd doesn't trigger next song
                            p.queue.clear();
                            // If paused, resume first to ensure stop works correctly in some Lavalink versions
                            if (p.paused) await p.setPause(false);
                            await p.stop(false);
                            count++;
                        } catch (e) { console.error(`[Stop] Error Bot ${b.index}:`, e.message); }
                    }
                }
            }
            res.json({ status: 'success', message: `Stopped music on ${count} players.` });
        });

        this.app.post('/api/music/skip', async (req, res) => {
            const { targetBot } = req.body;
            console.log(`[Web] Skip Music request (Target: ${targetBot || 'all'})`);
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            if (typeof p.skip === 'function') {
                                await p.skip();
                            } else {
                                await p.stop(false);
                            }
                            count++;
                        } catch (e) { console.error(`[Skip] Error`, e); }
                    }
                }
            }
            res.json({ status: 'success', message: `Skipped track on ${count} players.` });
        });

        this.app.post('/api/music/pause', async (req, res) => {
            const { targetBot } = req.body;
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            await p.setPause(true);
                            count++;
                        } catch (e) { console.error(`[Pause] Error Bot ${b.index}:`, e.message); }
                    }
                }
            }
            res.json({ status: 'success', message: `Paused music on ${count} players.` });
        });

        this.app.post('/api/music/resume', async (req, res) => {
            const { targetBot } = req.body;
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            await p.setPause(false);
                            count++;
                        } catch (e) { console.error(`[Resume] Error Bot ${b.index}:`, e.message); }
                    }
                }
            }
            res.json({ status: 'success', message: `Resumed music on ${count} players.` });
        });

        this.app.post('/api/music/seek', async (req, res) => {
            const { offset, position, targetBot } = req.body;
            console.log(`[Web] Seek request: offset=${offset}, position=${position} (Target: ${targetBot || 'all'})`);
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            if (p.playing && p.queue.current) {
                                let newPos = p.position;
                                if (offset !== undefined) newPos += offset;
                                if (position !== undefined) newPos = position;

                                const trackDuration = p.queue.current.duration || p.queue.current.length || p.queue.current.info?.length || 0;
                                if (newPos < 0) newPos = 0;
                                if (trackDuration > 0 && newPos > trackDuration) newPos = trackDuration - 1000;
                                if (typeof p.seek === 'function') {
                                    await p.seek(newPos);
                                    count++;
                                }
                            }
                        } catch (e) { }
                    }
                }
            }
            res.json({ status: 'success', message: `Seeked by offset ${offset} or position ${position} on ${count} players.` });
        });

        this.app.post('/api/music/loop', async (req, res) => {
            const { loop, targetBot } = req.body;
            console.log(`[Web] Loop request: ${loop} (Target: ${targetBot || 'all'})`);
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            p.setLoop(loop ? 'song' : 'none');
                            count++;
                        } catch (e) { }
                    }
                }
            }
            res.json({ status: 'success', message: `Loop set to ${loop} on ${count} players.` });
        });

        this.app.post('/api/music/volume', async (req, res) => {
            const { volume, targetBot } = req.body;
            console.log(`[Web] Volume request: ${volume} (Target: ${targetBot || 'all'})`);
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            let parsedVol = Number(volume);
                            if (parsedVol >= 2000) {
                                // Prevent 16-bit integer overflow (white noise)
                                await p.setVolume(1000);
                                p.setFilter({
                                    equalizer: [
                                        { band: 0, gain: 1.0 },
                                        { band: 1, gain: 1.0 },
                                        { band: 2, gain: 1.0 },
                                        { band: 3, gain: 1.0 },
                                        { band: 4, gain: 1.0 },
                                        { band: 5, gain: 1.0 }
                                    ]
                                });
                            } else {
                                await p.setVolume(parsedVol);
                                // Optional: Reset extreme filter if it was set
                                if (parsedVol < 2000 && p.filters && p.filters.equalizer && p.filters.equalizer[0]?.gain === 1.0) {
                                    p.setFilter({});
                                }
                            }
                            count++;
                        } catch (e) { }
                    }
                }
            }
            res.json({ status: 'success', message: `Volume set to ${volume} on ${count} players.` });
        });

        this.app.get('/api/music/state', (req, res) => {
            const targetBot = req.query.targetBot || 'all';
            let state = null;
            if (global.bots) {
                let targets = global.bots;
                let targetBots = req.query.targetBots;
                if (targetBots && typeof targetBots === 'string') targetBots = targetBots.split(',').filter(Boolean);

                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                targets.some(b => {
                    const currentPlayers = getRainlinkPlayers(b.rainlink);
                    const p = currentPlayers[0];
                    if (p && p.playing && p.queue.current) {
                        if (req.query.debug === '1') {
                            state = p.queue.current;
                            return true;
                        }

                        state = {
                            title: p.queue.current.title,
                            position: Number(p.position) || 0,
                            duration: Number(p.queue.current.duration || p.queue.current.length || (p.queue.current.info ? p.queue.current.info.length : 0)) || 0,
                            isPaused: !!p.paused
                        };
                        return true;
                    }
                    return false;
                });
            }
            res.json(state || { position: 0, duration: 0 });
        });

        this.app.post('/api/music/filter', async (req, res) => {
            const { filter, targetBot } = req.body;
            console.log(`[Web] Filter request: ${filter} (Target: ${targetBot || 'all'})`);
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index == targetBot);
                }
                targets.forEach(b => {
                    if (b.rainlink && b.rainlink.players) {
                        const players = b.rainlink.players.collection || b.rainlink.players;
                        if (typeof players.forEach === 'function') {
                            players.forEach(async p => {
                                await this.applyFilterToPlayer(p, filter);
                                count++;
                            });
                        }
                    }
                });
            }
            res.json({ status: 'success', message: `Filter ${filter} applied to ${count} players.` });
        });

        // Profile Update (Refined)
        this.app.post('/api/profile/update', async (req, res) => {
            const { field, mode, value, targetBot } = req.body;
            console.log(`[Web] Profile Update: ${field} - ${mode} - ${value} (Target: ${targetBot})`);

            const defaultNames = ["VEROX", "VeroX", "VEROX CHEATS", "Control", "Night", "Nova", "Cipher", "Spectre", "Zenith", "Pulse"];
            const defaultBios = ["VEROX CHEATS SELF BOT", "Control Hub", "Always Active", "Vibes only", "Chilling", "Living Life", "Music Mode", "Online", "No DMs"];
            const defaultProns = ["he/him", "they/them", "it/its", "she/her"];
            const defaultStatuses = ["Listening to music", "VEROX CHEATS SELF BOT", "Active 24/7", "Don't DM", "Vibing"];

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index == targetBot);
            }

            for (const b of targets) {
                let finalValue = value;
                if (mode === 'rand') {
                    if (field === 'bio') finalValue = this.getRandomLine('bio.txt', defaultBios);
                    if (field === 'global_name') finalValue = this.getRandomLine('names.txt', defaultNames);
                    if (field === 'pronouns') finalValue = this.getRandomLine('pronouns.txt', defaultProns);
                    if (field === 'custom_status') finalValue = this.getRandomLine('randomstatus.txt', defaultStatuses);
                }

                try {
                    if (field === 'bio') {
                        // Discord accepts bio at the @me endpoint, not @me/profile for regular users, which can trigger locks
                        await axios.patch('https://discord.com/api/v9/users/@me', { bio: finalValue }, {
                            headers: { Authorization: b.token, 'Content-Type': 'application/json' }
                        });
                    } else if (field === 'pronouns') {
                        await axios.patch('https://discord.com/api/v9/users/@me/profile', { pronouns: finalValue }, {
                            headers: { Authorization: b.token, 'Content-Type': 'application/json' }
                        });
                    } else if (field === 'global_name') {
                        await axios.patch('https://discord.com/api/v9/users/@me', { global_name: finalValue }, {
                            headers: { Authorization: b.token, 'Content-Type': 'application/json' }
                        });
                    } else if (field === 'custom_status') {
                        await axios.patch('https://discord.com/api/v9/users/@me/settings', {
                            custom_status: { text: finalValue }
                        }, {
                            headers: { Authorization: b.token, 'Content-Type': 'application/json' }
                        });
                    }
                    console.log(`[Web] Updated ${field} for ${b.client.user?.tag || b.index}`);
                } catch (e) {
                    const status = e.response?.status;
                    const msg = e.response?.data?.message || e.message;
                    if (status === 403 || status === 401 || (status === 400 && String(msg).toLowerCase().includes('verify'))) {
                        this.handleLockedToken(b, 'Profile Update');
                    } else {
                        console.error(`[Web] Profile update error for bot ${b.index}:`, msg);
                    }
                }
                await new Promise(r => setTimeout(r, 1500)); // Rate limit buffer
            }
            res.json({ status: 'success', message: `Profile updates completed.` });
        });

        this.app.get('/api/profile/avatars/list', (req, res) => {
            const avatarDir = path.join(process.cwd(), 'avatars');
            if (!fs.existsSync(avatarDir)) {
                return res.json({ status: 'success', files: [] });
            }
            const files = fs.readdirSync(avatarDir).filter(f => /\.(jpg|jpeg|png|webp)$/i.test(f));
            res.json({ status: 'success', files });
        });

        this.app.post('/api/profile/avatar/set', async (req, res) => {
            const { type, value, targetBot } = req.body; // type: 'file' or 'url', value: filename or url
            console.log(`[Web] Setting avatar (${type}): ${value} (Target: ${targetBot})`);

            let avatarData;
            // ... (keep avatarData construction logic)
            if (type === 'file') {
                const filePath = path.join(process.cwd(), 'avatars', value);
                if (!fs.existsSync(filePath)) {
                    return res.json({ status: 'error', message: 'File not found.' });
                }
                const ext = path.extname(value).replace('.', '');
                const base64 = fs.readFileSync(filePath, { encoding: 'base64' });
                avatarData = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${base64}`;
            } else if (type === 'url') {
                try {
                    const response = await axios.get(value, { responseType: 'arraybuffer' });
                    const contentType = response.headers['content-type'];
                    const base64 = Buffer.from(response.data, 'binary').toString('base64');
                    avatarData = `data:${contentType};base64,${base64}`;
                } catch (e) {
                    return res.json({ status: 'error', message: 'Failed to fetch image from URL.' });
                }
            } else {
                return res.json({ status: 'error', message: 'Invalid type.' });
            }

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index == targetBot);
            }

            for (const b of targets) {
                try {
                    const headers = { Authorization: b.token, 'Content-Type': 'application/json' };
                    const response = await axios.patch('https://discord.com/api/v9/users/@me', { avatar: avatarData }, {
                        headers,
                        validateStatus: () => true
                    });

                    if (response.status === 200 || response.status === 204) {
                        console.log(`[Web] Avatar updated for ${b.client.user?.tag || b.index}`);
                    } else if (response.data.captcha_key) {
                        console.log(`[Web] Bot ${b.index} encountered avatar captcha (${response.data.captcha_service}). Solving...`);

                        const config = require('../config/config');
                        const CaptchaSolver = require('./captchaSolver');
                        const captchaToken = await CaptchaSolver.getFullToken(
                            response.data.captcha_sitekey,
                            response.data.captcha_rqdata,
                            config.openRouterKey
                        );

                        if (captchaToken) {
                            console.log(`[Web] Captcha solved for Bot ${b.index}. Retrying avatar update...`);
                            headers['X-Captcha-Key'] = captchaToken;
                            headers['X-Captcha-Rqtoken'] = response.data.captcha_rqtoken;

                            const retryResponse = await axios.patch('https://discord.com/api/v9/users/@me', { avatar: avatarData }, {
                                headers, validateStatus: () => true
                            });

                            if (retryResponse.status === 200 || retryResponse.status === 204) {
                                console.log(`[Web] Avatar updated for ${b.client.user?.tag || b.index} after captcha.`);
                            } else {
                                console.error(`[Web] Avatar update failed after captcha for bot ${b.index}:`, JSON.stringify(retryResponse.data));
                            }
                        } else {
                            console.error(`[Web] Avatar captcha solve failed for bot ${b.index}.`);
                        }
                    } else {
                        console.error(`[Web] Avatar update error for bot ${b.index}:`, JSON.stringify(response.data));
                    }
                } catch (e) {
                    const status = e.response?.status;
                    const msg = e.response?.data?.message || e.message;
                    if (status === 403 || status === 401 || (status === 400 && String(msg).toLowerCase().includes('verify'))) {
                        this.handleLockedToken(b, 'Avatar Update');
                    } else {
                        console.error(`[Web] Avatar update core error for bot ${b.index}:`, msg);
                    }
                }
                await new Promise(r => setTimeout(r, 2000));
            }
            res.json({ status: 'success', message: 'Avatar update completed.' });
        });


        this.app.post('/api/profile/avatar', async (req, res) => {
            const { targetBot } = req.body;
            console.log(`[Web] Random Avatar update triggered (Target: ${targetBot})`);
            const avatarDir = path.join(process.cwd(), 'avatars');
            if (!fs.existsSync(avatarDir)) {
                return res.json({ status: 'error', message: 'Avatars folder not found.' });
            }

            const files = fs.readdirSync(avatarDir).filter(f => /\.(jpg|jpeg|png|webp)$/i.test(f));
            if (files.length === 0) {
                return res.json({ status: 'error', message: 'No image files in avatars folder.' });
            }

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index == targetBot);
            }

            for (const b of targets) {
                try {
                    const randomFile = files[Math.floor(Math.random() * files.length)];
                    const filePath = path.join(avatarDir, randomFile);
                    const ext = path.extname(randomFile).replace('.', '');
                    const base64 = fs.readFileSync(filePath, { encoding: 'base64' });
                    const avatarData = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${base64}`;

                    const headers = { Authorization: b.token, 'Content-Type': 'application/json' };
                    const response = await axios.patch('https://discord.com/api/v9/users/@me', { avatar: avatarData }, {
                        headers, validateStatus: () => true
                    });

                    if (response.status === 200 || response.status === 204) {
                        console.log(`[Web] Avatar updated for ${b.client.user?.tag || b.index}`);
                    } else if (response.data.captcha_key) {
                        console.log(`[Web] Bot ${b.index} encountered avatar captcha (${response.data.captcha_service}). Solving...`);

                        const config = require('../config/config');
                        const CaptchaSolver = require('./captchaSolver');
                        const captchaToken = await CaptchaSolver.getFullToken(
                            response.data.captcha_sitekey,
                            response.data.captcha_rqdata,
                            config.openRouterKey
                        );

                        if (captchaToken) {
                            console.log(`[Web] Captcha solved for Bot ${b.index}. Retrying avatar update...`);
                            headers['X-Captcha-Key'] = captchaToken;
                            headers['X-Captcha-Rqtoken'] = response.data.captcha_rqtoken;

                            const retryResponse = await axios.patch('https://discord.com/api/v9/users/@me', { avatar: avatarData }, {
                                headers, validateStatus: () => true
                            });

                            if (retryResponse.status === 200 || retryResponse.status === 204) {
                                console.log(`[Web] Avatar updated for ${b.client.user?.tag || b.index} after captcha.`);
                            } else {
                                console.error(`[Web] Avatar update failed after captcha for bot ${b.index}:`, JSON.stringify(retryResponse.data));
                            }
                        } else {
                            console.error(`[Web] Avatar captcha solve failed for bot ${b.index}.`);
                        }
                    } else {
                        console.error(`[Web] Avatar update error for bot ${b.index}:`, JSON.stringify(response.data));
                    }
                } catch (e) {
                    const status = e.response?.status;
                    const msg = e.response?.data?.message || e.message;
                    if (status === 403 || status === 401 || (status === 400 && String(msg).toLowerCase().includes('verify'))) {
                        this.handleLockedToken(b, 'Random Avatar Update');
                    } else {
                        console.error(`[Web] Avatar update error for bot ${b.index}:`, msg);
                    }
                }
                await new Promise(r => setTimeout(r, 2000));
            }
            res.json({ status: 'success', message: 'Avatar updates completed.' });
        });

        this.app.post('/api/music/fix', async (req, res) => {
            console.log(`[Web] Fixing playback (Hard Reset)...`);
            if (global.bots) {
                for (const b of global.bots) {
                    if (b.rainlink && b.rainlink.players) {
                        const playersList = b.rainlink.players.collection
                            ? [...b.rainlink.players.collection.values()]
                            : (typeof b.rainlink.players.values === 'function' ? [...b.rainlink.players.values()] : []);

                        for (const player of playersList) {
                            try {
                                const gid = player.guildId;
                                const vid = player.voiceId;
                                const tid = player.textId;
                                await player.destroy();
                                await b.rainlink.create({
                                    guildId: gid,
                                    voiceId: vid,
                                    textId: tid,
                                    shardId: 0,
                                    deaf: true
                                });
                                console.log(`[Web] Hard reset player for bot ${b.index}`);
                            } catch (e) { }
                        }
                    }
                }
            }
            res.json({ status: 'success', message: `Playback hard reset triggered.` });
        });

        this.app.post('/api/server/join', async (req, res) => {
            const { invite_url, targetBot } = req.body;
            if (!invite_url) return res.json({ status: 'error', message: 'Invite URL is required' });

            const inviteCode = invite_url.split('/').pop().split('?')[0];
            console.log(`[Web] Join Server: ${inviteCode} (Target: ${targetBot || 'all'})`);

            let joined = 0;
            let failed = 0;
            let captchaCount = 0;

            const getRandomStealthHeaders = (token) => {
                const platforms = ['Windows', 'Macintosh', 'X11'];
                const browsers = [
                    { name: 'Chrome', ver: '120.0.0.0', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
                    { name: 'Firefox', ver: '121.0', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0' },
                    { name: 'Edge', ver: '120.0.2210.121', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.2210.121' }
                ];
                const platform = platforms[Math.floor(Math.random() * platforms.length)];
                const browser = browsers[Math.floor(Math.random() * browsers.length)];
                const buildNumber = 255000 + Math.floor(Math.random() * 5000);

                return {
                    'Authorization': token,
                    'Content-Type': 'application/json',
                    'User-Agent': browser.ua,
                    'X-Context-Properties': Buffer.from(JSON.stringify({ location: "Invite Button Embed" })).toString('base64'),
                    'X-Super-Properties': Buffer.from(JSON.stringify({
                        "os": platform, "browser": browser.name, "device": "", "system_locale": "en-US", "browser_user_agent": browser.ua, "browser_version": browser.ver, "os_version": "10", "referrer": "", "referring_domain": "", "referrer_current": "", "referring_domain_current": "", "release_channel": "stable", "client_build_number": buildNumber, "client_event_source": null
                    })).toString('base64')
                };
            };

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
            }

            console.log(`[Web] Filtered Join Targets: ${targets.length} bots out of ${global.bots.length}`);

            const solveCaptcha = async (sitekey, service, rqdata) => {
                const config = require('../config/config');
                if (!config.openRouterKey) {
                    console.error("[Web] OpenRouterKey missing in config!");
                    return null;
                }

                try {
                    console.log(`[Web] Attempting to solve ${service} via OpenRouter...`);
                    const token = await CaptchaSolver.getFullToken(sitekey, rqdata, config.openRouterKey);
                    return token;
                } catch (e) {
                    console.error("[Web] Captcha solve error:", e.message);
                    return null;
                }
            };

            const handleVerificationAndOnboarding = async (bot, guildId) => {
                try {
                    // Member Verification (Rules)
                    const verifyRes = await axios.get(`https://discord.com/api/v9/guilds/${guildId}/member-verification?with_guild=false`, {
                        headers: { authorization: bot.token },
                        validateStatus: () => true
                    });

                    if (verifyRes.status === 200 && verifyRes.data && verifyRes.data.form_fields) {
                        const formFields = verifyRes.data.form_fields.map(field => {
                            if (field.field_type === 'TERMS') field.response = true;
                            return field;
                        });
                        await axios.put(`https://discord.com/api/v9/guilds/${guildId}/requests/@me`, {
                            version: verifyRes.data.version,
                            form_fields: formFields
                        }, {
                            headers: { authorization: bot.token, 'content-type': 'application/json' },
                            validateStatus: () => true
                        });
                        console.log(`[Web] Bot ${bot.index} completed rules verification.`);
                    }

                    // Check for Bot Button Verification (e.g. Wick, Carl, Double Counter)
                    try {
                        await new Promise(r => setTimeout(r, 2000));
                        const guild = bot.client.guilds.cache.get(guildId);

                        if (guild) {
                            const verifyKeywords = ['verify', 'verification', 'rules', 'welcome', 'gate', 'start'];
                            const targetChannels = guild.channels.cache.filter(c =>
                                c.isText() && verifyKeywords.some(kw => c.name.toLowerCase().includes(kw))
                            );

                            for (const channel of targetChannels.values()) {
                                try {
                                    const messagesRes = await axios.get(`https://discord.com/api/v9/channels/${channel.id}/messages?limit=15`, {
                                        headers: { authorization: bot.token },
                                        validateStatus: () => true
                                    });

                                    if (messagesRes.status === 200 && Array.isArray(messagesRes.data)) {
                                        let clicked = false;
                                        for (const msg of messagesRes.data) {
                                            if (msg.components && msg.components.length > 0) {
                                                for (const row of msg.components) {
                                                    for (const component of row.components) {
                                                        if (component.type === 2) {
                                                            const label = component.label ? component.label.toLowerCase() : '';
                                                            const customId = component.custom_id ? component.custom_id.toLowerCase() : '';

                                                            if (label.includes('verify') || label.includes('accept') || label.includes('agree') || label.includes('start') || customId.includes('verify')) {
                                                                const payload = {
                                                                    type: 3,
                                                                    guild_id: guildId,
                                                                    channel_id: channel.id,
                                                                    message_flags: 0,
                                                                    message_id: msg.id,
                                                                    application_id: msg.author.id,
                                                                    session_id: bot.client.ws.sessionId || "fc0803bf2dffe3def79aa8070624867c",
                                                                    data: {
                                                                        component_type: 2,
                                                                        custom_id: component.custom_id
                                                                    }
                                                                };

                                                                await axios.post('https://discord.com/api/v9/interactions', payload, {
                                                                    headers: { authorization: bot.token, 'content-type': 'application/json' },
                                                                    validateStatus: () => true
                                                                });

                                                                console.log(`[Web] Bot ${bot.index} clicked verify button in #${channel.name}`);
                                                                clicked = true;
                                                                break;
                                                            }
                                                        }
                                                    }
                                                    if (clicked) break;
                                                }
                                            }
                                            if (clicked) break;
                                        }
                                        if (clicked) break;
                                    }
                                } catch (e) { }
                            }
                        }
                    } catch (e) {
                        console.error(`[Web] Bot ${bot.index} button verification error:`, e.message);
                    }

                    // Onboarding
                    const onboardRes = await axios.get(`https://discord.com/api/v9/guilds/${guildId}/onboarding`, {
                        headers: { authorization: bot.token },
                        validateStatus: () => true
                    });

                    if (onboardRes.status === 200 && onboardRes.data && onboardRes.data.prompts) {
                        const responses = [];
                        for (const prompt of onboardRes.data.prompts) {
                            if (prompt.options && prompt.options.length > 0) {
                                responses.push(prompt.options[0].id);
                            }
                        }
                        if (responses.length > 0) {
                            await axios.post(`https://discord.com/api/v9/guilds/${guildId}/onboarding-responses`, {
                                onboarding_responses: responses,
                                onboarding_prompts_seen: {},
                                onboarding_responses_seen: {}
                            }, {
                                headers: { authorization: bot.token, 'content-type': 'application/json' },
                                validateStatus: () => true
                            });
                            console.log(`[Web] Bot ${bot.index} completed onboarding.`);
                        }
                    }
                } catch (e) {
                    console.error(`[Web] Bot ${bot.index} verification/onboarding error:`, e.message);
                }
            };

            for (const b of targets) {
                if (!b.client.isReady()) continue;

                try {
                    // Pre-flight: Get Cookies & Fingerprint
                    let stealthCookies = '';
                    let fingerprint = '';
                    try {
                        console.log(`[Web] Pre-fetching fingerprint & cookies for Bot ${b.index}...`);
                        const fwRes = await axios.get('https://discord.com/api/v9/experiments', {
                            headers: {
                                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                                'Accept': '*/*',
                                'Accept-Language': 'en-US,en;q=0.9',
                                'Authorization': b.token,
                                'Connection': 'keep-alive'
                            },
                            validateStatus: () => true
                        });

                        if (fwRes.headers && fwRes.headers['set-cookie']) {
                            const cookies = fwRes.headers['set-cookie'];
                            const dcfduid = cookies.find(c => c.startsWith('__dcfduid='))?.split(';')[0];
                            const sdcfduid = cookies.find(c => c.startsWith('__sdcfduid='))?.split(';')[0];
                            if (dcfduid && sdcfduid) stealthCookies = `${dcfduid}; ${sdcfduid};`;
                        }
                        if (fwRes.data && fwRes.data.fingerprint) {
                            fingerprint = fwRes.data.fingerprint;
                        }
                        console.log(`[Web] Bot ${b.index} Stealth Init - Cookies: ${stealthCookies ? 'Yes' : 'No'}, FP: ${fingerprint ? 'Yes' : 'No'}`);
                    } catch (e) {
                        console.warn(`[Web] Bot ${b.index} stealth init failed, proceeding anyway...`);
                    }

                    const payload = {
                        session_id: b.client.ws.sessionId || "fc0803bf2dffe3def79aa8070624867c"
                    };

                    const baseHeaders = getRandomStealthHeaders(b.token);
                    const joinHeaders = { ...baseHeaders };
                    if (stealthCookies) joinHeaders['Cookie'] = stealthCookies;
                    if (fingerprint) joinHeaders['x-fingerprint'] = fingerprint;

                    console.log(`[Web] Bot ${b.index} attempting to join ${inviteCode}...`);
                    const response = await axios.post(`https://discord.com/api/v9/invites/${inviteCode}`, payload, {
                        headers: joinHeaders,
                        validateStatus: () => true
                    });

                    if (response.status === 200 || response.status === 204) {
                        joined++;
                        console.log(`[Web] ✅ Bot ${b.index} joined server successfully.`);
                        if (response.data && response.data.guild && response.data.guild.id) {
                            handleVerificationAndOnboarding(b, response.data.guild.id);
                        }
                    } else if (response.data && response.data.captcha_key) {
                        console.log(`[Web] ⚠️ Bot ${b.index} hit captcha on join (${response.data.captcha_service}). Solving...`);
                        captchaCount++;

                        const captchaToken = await solveCaptcha(
                            response.data.captcha_sitekey,
                            response.data.captcha_service,
                            response.data.captcha_rqdata
                        );

                        if (captchaToken) {
                            console.log(`[Web] Captcha solved for Bot ${b.index}. Retrying join...`);
                            joinHeaders['X-Captcha-Key'] = captchaToken;
                            joinHeaders['X-Captcha-Rqtoken'] = response.data.captcha_rqtoken;

                            const retryResponse = await axios.post(`https://discord.com/api/v9/invites/${inviteCode}`, payload, {
                                headers: joinHeaders,
                                validateStatus: () => true
                            });

                            if (retryResponse.status === 200 || retryResponse.status === 204) {
                                joined++;
                                console.log(`[Web] ✅ Bot ${b.index} joined successfully after CAPTCHA.`);
                                if (retryResponse.data && retryResponse.data.guild && retryResponse.data.guild.id) {
                                    handleVerificationAndOnboarding(b, retryResponse.data.guild.id);
                                }
                            } else {
                                failed++;
                                console.error(`[Web] ❌ Bot ${b.index} join failed after CAPTCHA:`, retryResponse.data ? retryResponse.data.message : retryResponse.status);
                            }
                        } else {
                            failed++;
                            console.error(`[Web] ❌ CAPTCHA solve failed for Bot ${b.index}.`);
                        }
                    } else {
                        failed++;
                        console.error(`[Web] ❌ Bot ${b.index} failed to join:`, response.data ? response.data.message : response.status);
                    }
                } catch (e) {
                    failed++;
                    console.error(`[Web] Bot ${b.index} Join Error:`, e.message);
                }

                // Add random delay between joins (5 to 10 seconds)
                const joinDelay = Math.floor(Math.random() * 5000) + 5000;
                await new Promise(r => setTimeout(r, joinDelay));
            }
            res.json({
                status: 'success',
                message: `Join process finished: ${joined} joined, ${failed} failed (${captchaCount} captchas).`
            });
        });

        // Advanced Spammer (Friend Requests & DMs)
        this.app.post('/api/tokens/friend-request', async (req, res) => {
            const { targetUser, targetBot } = req.body;
            console.log(`[Web] Friend Request Spam to: ${targetUser} (Target: ${targetBot || 'all'})`);

            if (!targetUser) return res.json({ status: 'error', message: 'Target User is required' });

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
            }

            // Resolve User ID if Username is provided
            let resolvedUserId = targetUser;
            if (!/^\d{17,20}$/.test(targetUser) && targets.length > 0) {
                try {
                    console.log(`[Web] Attempting to resolve username ${targetUser} to ID...`);
                    // This is a naive attempt; Discord's add friend endpoint accepts username#0000 
                    // or just username in the new system directly in the payload!
                } catch (e) { }
            }

            let sentCount = 0;
            let captchaCount = 0;
            let failCount = 0;

            for (const b of targets) {
                if (!b.client.isReady()) continue;

                try {
                    const payload = {};
                    if (/^\d{17,20}$/.test(targetUser)) {
                        // It's an ID
                        // Discord's relationship endpoint uses the ID in the URL
                        // PUT /api/v9/users/@me/relationships/{user_id} payload: {type: 1}
                        console.log(`[Web] Sending FR to ID ${targetUser} using bot ${b.index}`);
                        const response = await axios.put(`https://discord.com/api/v9/users/@me/relationships/${targetUser}`, {
                            type: 1
                        }, {
                            headers: { authorization: b.token, 'content-type': 'application/json' },
                            validateStatus: () => true
                        });

                        if (response.status === 204) {
                            sentCount++;
                            console.log(`[Web] ✅ Bot ${b.index} sent friend request successfully.`);
                        } else if (response.data && response.data.captcha_key) {
                            captchaCount++;
                            failCount++;
                            console.log(`[Web] ⚠️ Bot ${b.index} hit captcha on friend request.`);
                        } else {
                            failCount++;
                            console.log(`[Web] ❌ Bot ${b.index} FR failed: ${response.data ? response.data.message : response.status}`);
                        }
                    } else {
                        // It's a Username or Username#Discriminator
                        let username = targetUser;
                        let discriminator = null;

                        if (targetUser.includes('#')) {
                            const parts = targetUser.split('#');
                            username = parts[0];
                            discriminator = parseInt(parts[1]);
                        }

                        console.log(`[Web] Sending FR to Username ${targetUser} using bot ${b.index}`);
                        const payload = { username: username };
                        if (discriminator !== null && !isNaN(discriminator)) {
                            payload.discriminator = discriminator;
                        }

                        const response = await axios.post('https://discord.com/api/v9/users/@me/relationships', payload, {
                            headers: { authorization: b.token, 'content-type': 'application/json' },
                            validateStatus: () => true
                        });

                        if (response.status === 204 || response.status === 200) {
                            sentCount++;
                            console.log(`[Web] ✅ Bot ${b.index} sent friend request successfully.`);
                        } else if (response.data && response.data.captcha_key) {
                            captchaCount++;
                            failCount++;
                            console.log(`[Web] ⚠️ Bot ${b.index} hit captcha on friend request.`);
                        } else {
                            failCount++;
                            console.log(`[Web] ❌ Bot ${b.index} FR failed: ${response.data ? response.data.message : response.status}`);
                        }
                    }
                } catch (e) {
                    failCount++;
                    console.error(`[Web] Bot ${b.index} FR Error:`, e.message);
                }

                // Add random delay to prevent instant ban/rate limit (3 to 6 seconds)
                const jitter = Math.floor(Math.random() * 3000) + 3000;
                await new Promise(r => setTimeout(r, jitter));
            }

            res.json({ status: 'success', message: `Friend Requests: ${sentCount} Sent, ${failCount} Failed (${captchaCount} Captchas)` });
        });

        this.app.post('/api/tokens/dm-spam', async (req, res) => {
            const { targetUser, content, targetBot } = req.body;
            console.log(`[Web] DM Spam to: ${targetUser} (Target: ${targetBot || 'all'})`);

            if (!targetUser || !content) return res.json({ status: 'error', message: 'Target User and Content are required' });

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
            }

            let sentCount = 0;
            let failCount = 0;

            for (const b of targets) {
                if (!b.client.isReady()) continue;

                try {
                    let targetUserId = targetUser;

                    // If it's a username, try to fetch the user ID first (requires caching or mutual servers)
                    // If it's just an ID format, proceed
                    if (!/^\d{17,20}$/.test(targetUser)) {
                        // Attempt to find by username in cache
                        const user = b.client.users.cache.find(u => u.username === targetUser || u.tag === targetUser);
                        if (user) {
                            targetUserId = user.id;
                        } else {
                            console.log(`[Web] Bot ${b.index} cannot find ID for username ${targetUser}`);
                            failCount++;
                            continue;
                        }
                    }

                    // Open DM Channel
                    const dmRes = await axios.post('https://discord.com/api/v9/users/@me/channels', {
                        recipient_id: targetUserId
                    }, {
                        headers: { authorization: b.token, 'content-type': 'application/json' },
                        validateStatus: () => true
                    });

                    if (dmRes.status === 200 && dmRes.data && dmRes.data.id) {
                        const channelId = dmRes.data.id;

                        // Send Message
                        const msgRes = await axios.post(`https://discord.com/api/v9/channels/${channelId}/messages`, {
                            content: content,
                            nonce: Date.now().toString() + Math.random().toString().substring(2, 6)
                        }, {
                            headers: { authorization: b.token, 'content-type': 'application/json' },
                            validateStatus: () => true
                        });

                        if (msgRes.status === 200) {
                            sentCount++;
                            console.log(`[Web] ✅ Bot ${b.index} sent DM successfully.`);
                        } else {
                            failCount++;
                            console.log(`[Web] ❌ Bot ${b.index} DM failed: ${msgRes.data ? msgRes.data.message : msgRes.status}`);
                        }
                    } else if (dmRes.data && dmRes.data.captcha_key) {
                        failCount++;
                        console.log(`[Web] ⚠️ Bot ${b.index} hit captcha opening DM.`);
                    } else {
                        failCount++;
                        console.log(`[Web] ❌ Bot ${b.index} failed to open DM: ${dmRes.data ? dmRes.data.message : dmRes.status}`);
                    }
                } catch (e) {
                    failCount++;
                    console.error(`[Web] Bot ${b.index} DM Error:`, e.message);
                }

                // Add random delay to prevent rate limit (2 to 5 seconds)
                const jitter = Math.floor(Math.random() * 3000) + 2000;
                await new Promise(r => setTimeout(r, jitter));
            }

            res.json({ status: 'success', message: `DMs: ${sentCount} Sent, ${failCount} Failed` });
        });

        // Spammer (Refined)
        this.spamIntervals = new Map();
        this.app.post('/api/message/send', async (req, res) => {
            const { channel_id, content, interval, targetBot } = req.body;
            console.log(`[Web] Auto-spam start request (Target: ${targetBot || 'all'})`);

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index == targetBot);
            }

            console.log(`[Web-DEBUG] Spammer targets length: ${targets.length}. TargetBot was: '${targetBot}'. Included indices: ${targets.map(t => t.index).join(', ')}`);

            if (interval) {
                // Start Auto-Spam
                if (this.spamIntervals.has(channel_id + targetBot)) clearInterval(this.spamIntervals.get(channel_id + targetBot));

                const timer = setInterval(async () => {
                    for (const b of targets) {
                        if (b.client.isReady()) {
                            try {
                                const ch = b.client.channels.cache.get(channel_id) || await b.client.channels.fetch(channel_id).catch(e => {
                                    console.error(`[Web] Bot ${b.index} failed to fetch channel ${channel_id}:`, e.message);
                                    return null;
                                });
                                if (ch && ch.isText()) {
                                    await ch.send(content).then(() => {
                                        console.log(`[Web] Bot ${b.index} sent spam message to ${channel_id}`);
                                    }).catch(e => {
                                        console.error(`[Web] Bot ${b.index} failed to send message:`, e.message);
                                    });
                                } else {
                                    console.error(`[Web] Bot ${b.index} cannot send: Channel not found or not text-based.`);
                                }
                            } catch (e) {
                                console.error(`[Web] Bot ${b.index} spam loop error:`, e.message);
                            }
                        }
                    }
                }, (interval || 5) * 1000);

                this.spamIntervals.set(channel_id + targetBot, timer);
                return res.json({ status: 'success', message: `Started auto-spam on channel ${channel_id}` });
            }

            // Single Send
            let sent = 0;
            for (const b of targets) {
                if (b.client.isReady()) {
                    try {
                        const ch = b.client.channels.cache.get(channel_id) || await b.client.channels.fetch(channel_id).catch(e => {
                            console.error(`[Web] Bot ${b.index} failed to fetch channel ${channel_id}:`, e.message);
                            return null;
                        });
                        if (ch && ch.isText()) {
                            await ch.send(content).then(() => {
                                sent++;
                                console.log(`[Web] Bot ${b.index} sent SINGLE message to ${channel_id}`);
                            }).catch(e => {
                                console.error(`[Web] Bot ${b.index} failed to send SINGLE message:`, e.message);
                            });
                        } else {
                            console.error(`[Web] Bot ${b.index} cannot send: Channel not found or not text-based.`);
                        }
                    } catch (e) {
                        console.error(`[Web] Bot ${b.index} single send error:`, e.message);
                    }
                }
            }
            res.json({ status: 'success', message: `Sent message from ${sent} bots.` });
        });

        this.app.post('/api/message/stop', (req, res) => {
            const { targetBot } = req.body;
            console.log(`[Web] Stop spam request (Target: ${targetBot || 'all'})`);

            if (targetBot && targetBot !== 'all') {
                // Stop specific interval
                const keysToRemove = [];
                this.spamIntervals.forEach((timer, key) => {
                    if (key.endsWith(targetBot)) {
                        clearInterval(timer);
                        keysToRemove.push(key);
                    }
                });
                keysToRemove.forEach(k => this.spamIntervals.delete(k));
                res.json({ status: 'success', message: `Spamming stopped for bot ${targetBot}.` });
            } else {
                // Stop all
                this.spamIntervals.forEach(timer => clearInterval(timer));
                this.spamIntervals.clear();
                res.json({ status: 'success', message: 'All spamming stopped.' });
            }
        });

        // Follow Owner
        this.app.get('/api/follow/status', (req, res) => {
            res.json({ enabled: this.followOwnerEnabled });
        });

        this.app.post('/api/follow/toggle', (req, res) => {
            this.followOwnerEnabled = !this.followOwnerEnabled;
            console.log(`[Web] Follow Owner toggled to: ${this.followOwnerEnabled}`);
            res.json({ status: 'success', message: 'Toggled', enabled: this.followOwnerEnabled });
        });

        // Settings
        this.app.post('/api/status', async (req, res) => {
            const { type, text, status } = req.body;
            console.log(`[Web] Set RPC: ${status} | ${type} ${text}`);

            if (global.bots) {
                const promises = global.bots.map(async b => {
                    if (b.client.isReady()) {
                        try {
                            // Deep clear: Set to empty first
                            await b.client.user.setPresence({ activities: [], status: status || 'online' });

                            // Small delay for Discord to register the clear
                            await new Promise(r => setTimeout(r, 200));

                            if (text) {
                                await b.client.user.setPresence({
                                    activities: [{ name: text, type: type.toUpperCase() }],
                                    status: status || 'online'
                                });
                            }
                        } catch (e) { }
                    }
                });
                await Promise.all(promises);
            }
            res.json({ status: 'success', message: 'RPC updated exclusively.' });
        });
        // Mic Streaming Endpoints
        this.app.post('/api/audio/upload', this.upload.single('audio'), (req, res) => {
            if (!req.file) return res.json({ status: 'error', message: 'No file uploaded' });
            res.json({ status: 'success', filename: req.file.filename });
        });

        this.app.get('/api/audio/list', async (req, res) => {
            try {
                const audiosDir = path.join(process.cwd(), 'audios');
                if (!fs.existsSync(audiosDir)) fs.mkdirSync(audiosDir);
                const files = fs.readdirSync(audiosDir).filter(f =>
                    f.endsWith('.mp3') || f.endsWith('.wav') || f.endsWith('.m4a') || f.endsWith('.ogg') || f.endsWith('.flac') || f.endsWith('.opus')
                );
                res.json({ status: 'success', files });
            } catch (e) {
                res.json({ status: 'error', message: e.message });
            }
        });

        this.app.post('/api/audio/play', async (req, res) => {
            const { file, targetBot, volume, filter } = req.body;
            if (!file) return res.json({ status: 'error', message: 'No file selected' });

            const filePath = path.join(process.cwd(), 'audios', file).replace(/\\/g, '/');
            if (!fs.existsSync(filePath)) return res.json({ status: 'error', message: 'File not found' });

            console.log(`[Web] Custom Audio Play: ${file} (Target: ${targetBot || 'all'})`);

            let found = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
                }

                const playPromises = targets.map(async (b) => {
                    if (!b.client?.isReady()) {
                        console.warn(`[Web Play Debug] Custom Audio: Bot ${b.index} not ready.`);
                        return;
                    }
                    try {
                        let activePlayers = [];
                        const currentPlayers = getRainlinkPlayers(b.rainlink);

                        if (currentPlayers.length > 0) {
                            activePlayers = currentPlayers;
                            console.log(`[Web Play Debug] Bot ${b.index} has ${activePlayers.length} active players for custom audio.`);
                        } else {
                            // Recovery: Find if bot is in a VC
                            let activeGuild = null;
                            let activeChannelId = null;

                            b.client.guilds.cache.forEach(g => {
                                const voiceState = g.voiceStates.cache.get(b.client.user.id);
                                if (voiceState && voiceState.channelId) {
                                    activeGuild = g;
                                    activeChannelId = voiceState.channelId;
                                }
                            });

                            if (activeGuild && activeChannelId) {
                                try {
                                    console.log(`[Web Play Debug] Bot ${b.index} in VC (${activeChannelId}) but no player. Recreating for custom audio...`);
                                    const newPlayer = await b.rainlink.create({
                                        guildId: activeGuild.id,
                                        voiceId: activeChannelId,
                                        textId: activeGuild.channels.cache.filter(c => c.isText()).first()?.id,
                                        shardId: 0,
                                        deaf: true,
                                        mute: false
                                    });
                                    activePlayers = [newPlayer];
                                    console.log(`[Web Play Debug] Bot ${b.index} player recreated successfully for custom audio.`);
                                } catch (e) {
                                    console.error(`[Web Play Debug] Custom Audio Player recovery failed for Bot ${b.index}:`, e.message);
                                }
                            } else {
                                console.warn(`[Web Play Debug] Bot ${b.index} is not in any VC and has no players. Cannot play custom audio.`);
                            }
                        }

                        if (activePlayers.length === 0) {
                            console.error(`[Web Play Debug] Bot ${b.index} failed to produce active players for custom audio.`);
                            return;
                        }

                        // Use 'local' search engine for local files
                        // Use directSearch= to prevent Rainlink from prepending an invalid search engine prefix
                        // Use raw absolute path for Lavalink v4 local source. 
                        // Some Lavalink versions/plugins don't like the 'local:' prefix.
                        const query = `directSearch=${filePath}`;
                        console.log(`[Web Play Debug] Bot ${b.index} searching for local file: ${query}`);
                        const searchResult = await b.rainlink.search(query, { requester: OWNER_ID });

                        if (!searchResult || !searchResult.tracks || searchResult.tracks.length === 0) {
                            console.error(`[Web Play Debug] Bot ${b.index} searchResult empty for: ${query}`);
                        }

                        if (searchResult && searchResult.tracks && searchResult.tracks.length > 0) {
                            const track = searchResult.tracks[0];
                            for (const player of activePlayers) {
                                try {
                                    player.queue.add(track);
                                    console.log(`[Web Play Debug] Bot ${b.index} attempting custom audio play in guild ${player.guildId}. Player playing state: ${player.playing}`);

                                    if (!player.playing) {
                                        await player.play().then(() => {
                                            console.log(`[Web Play Debug] Bot ${b.index} custom audio play command sent successfully.`);
                                        }).catch(err => {
                                            console.error(`[Web Play Debug] Bot ${b.index} custom audio play error: ${err.message}`);
                                        });

                                        // Apply volume/filter if provided
                                        if (volume !== undefined) {
                                            try { await player.setVolume(Number(volume)); } catch (e) { }
                                        }
                                        if (filter) {
                                            try { await this.applyFilterToPlayer(player, filter); } catch (e) { }
                                        }
                                    } else {
                                        console.log(`[Web Play Debug] Bot ${b.index} already playing, custom track added to queue.`);
                                    }
                                    found++;
                                } catch (e) {
                                    console.error(`[Web Play Debug] Bot ${b.index} custom player error: ${e.message}`);
                                }
                            }
                        } else {
                            console.warn(`[Web Play Debug] No tracks found for file: ${filePath} on Bot ${b.index}. Lavalink local support: Yes`);
                        }
                    } catch (e) {
                        console.error(`[Web Play Debug] Bot ${b.index} Custom Audio Error:`, e.stack || e.message);
                    }
                });

                await Promise.all(playPromises);
            }
            res.json({ status: 'success', message: `Playing ${file} on ${found} players.` });
        });

        this.app.post('/api/audio/stop', async (req, res) => {
            const { targetBot } = req.body;
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            await p.stop(false);
                            count++;
                        } catch (e) { }
                    }
                }
            }
            res.json({ status: 'success', message: `Stopped audio on ${count} players.` });
        });

        this.app.post('/api/audio/volume', async (req, res) => {
            const { volume, targetBot } = req.body;
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            const parsedVol = Number(volume);
                            if (parsedVol >= 2000) {
                                await p.setVolume(1000);
                                await p.setFilter({
                                    equalizer: [
                                        { band: 0, gain: 1.0 }, { band: 1, gain: 1.0 }, { band: 2, gain: 1.0 },
                                        { band: 3, gain: 1.0 }, { band: 4, gain: 1.0 }, { band: 5, gain: 1.0 }
                                    ]
                                });
                            } else {
                                await p.setVolume(parsedVol);
                                if (parsedVol < 2000 && p.filters && p.filters.equalizer && p.filters.equalizer[0]?.gain === 1.0) {
                                    await p.setFilter({});
                                }
                            }
                            count++;
                        } catch (e) { }
                    }
                }
            }
            res.json({ status: 'success', message: `Volume set to ${volume} on ${count} players.` });
        });

        this.app.post('/api/audio/filter', async (req, res) => {
            const { filter, targetBot } = req.body;
            let count = 0;
            if (global.bots) {
                let targets = global.bots;
                const targetBots = req.body.targetBots;
                if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                    targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
                } else if (targetBot && targetBot !== 'all') {
                    targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
                }
                for (const b of targets) {
                    const players = getRainlinkPlayers(b.rainlink);
                    for (const p of players) {
                        try {
                            await this.applyFilterToPlayer(p, filter);
                            count++;
                        } catch (e) { }
                    }
                }
            }
            res.json({ status: 'success', message: `Filter ${filter} applied to ${count} players.` });
        });

        this.app.post('/api/tts', async (req, res) => {
            const { text } = req.body;
            if (!text) return res.json({ status: 'error', message: 'No text provided.' });

            console.log(`[Web] TTS Triggered: ${text}`);
            const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(text)}&tl=en&client=tw-ob`;

            console.log(`[Web] TTS: Checking ${global.bots ? global.bots.length : 0} bots...`);
            let found = 0;
            let botsInVc = 0;
            if (global.bots && global.bots.length > 0) {
                const promises = global.bots.map(async b => {
                    const ready = b.client?.isReady();
                    console.log(`[Web] Bot ${b.index} | Ready: ${ready} | Token: ${b.token ? 'YES' : 'NO'}`);
                    if (!ready) return;

                    try {
                        let players = b.rainlink.players;
                        let activePlayers = [];
                        if (players) {
                            if (players.collection) activePlayers = [...players.collection.values()];
                            else if (typeof players.values === 'function') activePlayers = [...players.values()];
                            else if (typeof players.forEach === 'function') {
                                players.forEach(p => activePlayers.push(p));
                            }
                        }

                        console.log(`[Web] Bot ${b.index} | Active Players Count: ${activePlayers.length}`);
                        if (activePlayers.length > 0) botsInVc++;
                        if (activePlayers.length === 0) return;

                        console.log(`[Web] Bot ${b.index} | Searching TTS: ${ttsUrl}`);

                        // Add timeout to search to prevent hangs
                        const searchPromise = b.rainlink.search(ttsUrl);
                        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Search timeout')), 10000));
                        const searchResult = await Promise.race([searchPromise, timeoutPromise]);

                        console.log(`[Web] Bot ${b.index} | TTS Search Result:`, searchResult ? searchResult.type : 'NONE');

                        if (searchResult?.tracks?.length) {
                            const track = searchResult.tracks[0];
                            for (const player of activePlayers) {
                                console.log(`[Web] Bot ${b.index} | Queuing TTS track...`);
                                player.queue.add(track);
                                if (!player.playing) await player.play();
                                found++;
                            }
                        } else {
                            console.error(`[Web] Bot ${b.index} | TTS No tracks found.`);
                        }
                    } catch (e) {
                        console.error(`[Web] Bot ${b.index} | TTS Error: ${e.message}`);
                    }
                });
                await Promise.all(promises);
            } else {
                console.error('[Web] TTS: global.bots is empty or undefined!');
            }

            console.log(`[Web] TTS process finished. Total Found: ${found} (Bots in VC: ${botsInVc})`);
            if (botsInVc === 0) {
                return res.json({ status: 'error', message: 'No bots are in a Voice Channel. Please join them to a VC first.' });
            }
            res.json({ status: 'success', message: found > 0 ? `TTS started on ${found} players.` : 'Failed to start TTS. Check console.' });
        });

        // Mass Reaction Endpoints
        this.app.post('/api/reactions/add', async (req, res) => {
            const { channel_id, message_id, emojis, targetBot } = req.body;
            console.log(`[Web] Mass Reaction [ADD]: Ch:${channel_id}, Msg:${message_id} (Target: ${targetBot})`);

            const emojiList = emojis.split(',').map(e => e.trim()).filter(Boolean);
            let totalReacted = 0;
            let errors = { access: 0, perm: 0, other: 0, offline: 0 };

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
            }

            for (const b of targets) {
                if (!b.client?.isReady()) {
                    errors.offline++;
                    continue;
                }
                try {
                    const channel = await b.client.channels.fetch(channel_id).catch(e => {
                        if (e.code === 50001) errors.access++;
                        else errors.other++;
                        return null;
                    });
                    if (!channel) continue;

                    const message = await channel.messages.fetch(message_id).catch(e => {
                        if (e.code === 50001) errors.access++;
                        else errors.other++;
                        return null;
                    });
                    if (!message) continue;

                    for (const emoji of emojiList) {
                        try {
                            await message.react(emoji);
                            totalReacted++;
                        } catch (e) {
                            if (e.code === 50013) errors.perm++; // Missing Permissions
                            else if (e.code === 50001) errors.access++; // Missing Access
                            else if (e.code === 10014) errors.other++; // Unknown Emoji
                            else errors.other++;
                            console.error(`[Web] Bot ${b.index} reaction error:`, e.message);
                        }
                        await new Promise(r => setTimeout(r, 600));
                    }
                } catch (e) {
                    errors.other++;
                }
            }

            let errorMsg = [];
            if (errors.offline) errorMsg.push(`${errors.offline} Offline`);
            if (errors.access) errorMsg.push(`${errors.access} No Access`);
            if (errors.perm) errorMsg.push(`${errors.perm} No Perms`);
            if (errors.other) errorMsg.push(`${errors.other} Misc Errors`);

            res.json({
                status: 'success',
                message: `Success: ${totalReacted} reactions. Failures: ${errorMsg.join(', ') || 'None'}`
            });
        });

        this.app.post('/api/reactions/copy', async (req, res) => {
            const { channel_id, message_id, targetBot } = req.body;
            console.log(`[Web] Mass Reaction [COPY]: Ch:${channel_id}, Msg:${message_id} (Target: ${targetBot})`);

            let totalReacted = 0;
            let errors = { access: 0, perm: 0, other: 0, offline: 0 };

            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
            }

            let emojisToCopy = [];
            let explorers = targets.filter(b => b.client?.isReady());
            if (explorers.length === 0) explorers = global.bots.filter(b => b.client?.isReady());

            if (explorers.length === 0) return res.json({ status: 'error', message: 'No online bots available.' });

            for (const explorer of explorers) {
                try {
                    const channel = await explorer.client.channels.fetch(channel_id).catch(() => null);
                    if (channel && channel.isText()) {
                        const message = await channel.messages.fetch(message_id).catch(() => null);
                        if (message && message.reactions.cache.size > 0) {
                            emojisToCopy = message.reactions.cache.map(r => r.emoji.id ? (r.emoji.animated ? `<a:${r.emoji.name}:${r.emoji.id}>` : `<:${r.emoji.name}:${r.emoji.id}>`) : r.emoji.name);
                            console.log(`[Web] Explorer Bot ${explorer.index} found ${emojisToCopy.length} reactions.`);
                            break; // Stop once we find someone who can see reactions
                        }
                    }
                } catch (e) { }
            }

            if (emojisToCopy.length === 0) return res.json({ status: 'error', message: 'No reactions found to copy.' });

            for (const b of targets) {
                if (!b.client?.isReady()) {
                    errors.offline++;
                    continue;
                }
                try {
                    const channel = await b.client.channels.fetch(channel_id).catch(() => null);
                    if (!channel) {
                        errors.access++;
                        continue;
                    }
                    const message = await channel.messages.fetch(message_id).catch(() => null);
                    if (!message) {
                        errors.access++;
                        continue;
                    }

                    for (const emoji of emojisToCopy) {
                        try {
                            const alreadyReacted = message.reactions.cache.get(emoji)?.users.cache.has(b.client.user.id);
                            if (!alreadyReacted) {
                                await message.react(emoji);
                                totalReacted++;
                            }
                        } catch (e) {
                            if (e.code === 50013) errors.perm++;
                            else errors.other++;
                        }
                        await new Promise(r => setTimeout(r, 600));
                    }
                } catch (e) {
                    errors.other++;
                }
            }

            let errorMsg = [];
            if (errors.offline) errorMsg.push(`${errors.offline} Offline`);
            if (errors.access) errorMsg.push(`${errors.access} No Access`);
            if (errors.perm) errorMsg.push(`${errors.perm} No Perms`);
            if (errors.other) errorMsg.push(`${errors.other} Misc Errors`);

            res.json({
                status: 'success',
                message: `Success: ${totalReacted} reactions cloned. Failures: ${errorMsg.join(', ') || 'None'}`
            });
        });

        this.app.post('/api/reactions/remove', async (req, res) => {
            const { channel_id, message_id, targetBot } = req.body;
            console.log(`[Web] Mass Reaction [REMOVE]: Ch:${channel_id}, Msg:${message_id} (Target: ${targetBot})`);

            let totalRemoved = 0;
            let targets = global.bots;
            const targetBots = req.body.targetBots;
            if (targetBots && Array.isArray(targetBots) && targetBots.length > 0) {
                targets = global.bots.filter(b => targetBots.includes(b.index.toString()) || targetBots.includes(Number(b.index)));
            } else if (targetBot && targetBot !== 'all') {
                targets = global.bots.filter(b => b.index.toString() === targetBot.toString());
            }

            for (const b of targets) {
                if (!b.client?.isReady()) continue;
                try {
                    const channel = b.client.channels.cache.get(channel_id) || await b.client.channels.fetch(channel_id).catch(() => null);
                    if (channel && channel.isText()) {
                        const message = await channel.messages.fetch(message_id).catch(() => null);
                        if (message) {
                            // Removing self reactions
                            const selfReactions = message.reactions.cache.filter(r => r.users.cache.has(b.client.user.id));
                            for (const reaction of selfReactions.values()) {
                                try {
                                    await reaction.users.remove(b.client.user.id);
                                    totalRemoved++;
                                } catch (e) { }
                                await new Promise(r => setTimeout(r, 300));
                            }
                        }
                    }
                } catch (e) { }
            }

            res.json({ status: 'success', message: `Finished: ${totalRemoved} reactions removed.` });
        });

        // Error Handler
        this.app.use((err, req, res, next) => {
            console.error('[Web Error]', err);
            res.status(500).json({ status: 'error', message: err.message });
        });
    }
}

module.exports = WebServer;
