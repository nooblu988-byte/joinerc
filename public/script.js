document.addEventListener('DOMContentLoaded', () => {
    // --- BOOT / INTRO OVERLAY ---
    const boot = document.getElementById('boot-overlay');
    if (boot) {
        // Make sure overlay stays long enough for animation to feel premium.
        setTimeout(() => {
            boot.classList.add('boot-hide');
            setTimeout(() => boot.remove(), 900);
        }, 4200);
    }

    // --- INTRO SOUND ---
    const welcomeSfx = document.getElementById('sfx-welcome');
    // autoplay may be blocked; we retry on first user interaction if needed
    if (welcomeSfx) {
        welcomeSfx.volume = 0.65;
        welcomeSfx.play().catch(() => { });
    }

    // --- CLICK SOUND + CLICK ANIMATION + RIPPLE (all buttons) ---
    const clickSfx = document.getElementById('sfx-click');
    function playClickSound() {
        if (!clickSfx) return;
        try {
            clickSfx.currentTime = 0;
            clickSfx.volume = 0.6;
            clickSfx.play().catch(() => { });
        } catch { }
    }

    function addRipple(btn, e) {
        const rect = btn.getBoundingClientRect();
        const size = Math.max(rect.width, rect.height) * 1.2;
        const x = (e.clientX || (rect.left + rect.width / 2)) - rect.left - size / 2;
        const y = (e.clientY || (rect.top + rect.height / 2)) - rect.top - size / 2;

        const ripple = document.createElement('span');
        ripple.className = 'btn-ripple';
        ripple.style.width = `${size}px`;
        ripple.style.height = `${size}px`;
        ripple.style.left = `${x}px`;
        ripple.style.top = `${y}px`;
        btn.appendChild(ripple);
        setTimeout(() => ripple.remove(), 700);
    }

    document.addEventListener('click', (e) => {
        const btn = e.target?.closest?.('button, .btn');
        if (!btn) return;
        if (btn.disabled) return;

        // If intro sound was blocked, start it on first interaction.
        if (welcomeSfx && welcomeSfx.paused && welcomeSfx.currentTime === 0) {
            welcomeSfx.play().catch(() => { });
        }

        playClickSound();
        btn.classList.remove('clicked');
        // force reflow so animation restarts
        void btn.offsetWidth;
        btn.classList.add('clicked');
        setTimeout(() => btn.classList.remove('clicked'), 260);

        if (btn.classList.contains('btn')) addRipple(btn, e);
    }, { passive: true });

    // --- LOGIN OVERLAY (after intro) ---
    const loginOverlay = document.getElementById('login-overlay');
    const loginCard = document.querySelector('.login-card');
    const loginUser = document.getElementById('login-username');
    const loginPass = document.getElementById('login-password');
    const loginBtn = document.getElementById('login-btn');

    function showLogin() {
        if (!loginOverlay) return;
        loginOverlay.classList.add('show');
        setTimeout(() => loginUser?.focus(), 50);
    }

    function hideLogin() {
        loginOverlay?.classList.remove('show');
    }

    function tryLogin() {
        const u = (loginUser?.value || '').trim();
        const p = (loginPass?.value || '').trim();
        if (u === '1' && p === '1') {
            hideLogin();
            // Ask notification permission once after login
            if ('Notification' in window && Notification.permission === 'default') {
                Notification.requestPermission().catch(() => { });
            }
            notifyTask('Login successful', 'Welcome to VEROX X AEGIS.');
        } else {
            if (loginCard) {
                loginCard.classList.remove('shake');
                void loginCard.offsetWidth;
                loginCard.classList.add('shake');
            }
            notifyTask('Login failed', 'Wrong username or password.');
        }
    }

    loginBtn?.addEventListener('click', tryLogin);
    loginPass?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') tryLogin();
    });
    loginUser?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') tryLogin();
    });

    // Show login after boot completes
    setTimeout(showLogin, 4300);

    // --- PARTICLES BACKGROUND (lightweight canvas) ---
    const canvas = document.getElementById('particles');
    if (canvas && canvas.getContext) {
        const ctx = canvas.getContext('2d', { alpha: true });
        let w = 0, h = 0, dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));

        const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const particleCount = prefersReduced ? 0 : Math.floor(Math.min(220, Math.max(110, (window.innerWidth * window.innerHeight) / 12000)));

        const particles = [];
        const rand = (min, max) => min + Math.random() * (max - min);

        function resize() {
            w = canvas.clientWidth || window.innerWidth;
            h = canvas.clientHeight || window.innerHeight;
            dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
            canvas.width = Math.floor(w * dpr);
            canvas.height = Math.floor(h * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }

        function init() {
            particles.length = 0;
            for (let i = 0; i < particleCount; i++) {
                particles.push({
                    x: rand(0, w),
                    y: rand(0, h),
                    vx: rand(-0.22, 0.22),
                    vy: rand(-0.18, 0.18),
                    r: rand(0.8, 2.2),
                    a: rand(0.12, 0.55)
                });
            }
        }

        let last = performance.now();
        function tick(now) {
            const dt = Math.min(32, now - last);
            last = now;

            ctx.clearRect(0, 0, w, h);
            if (particles.length === 0) return requestAnimationFrame(tick);

            // Draw particles + connections
            for (let i = 0; i < particles.length; i++) {
                const p = particles[i];
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                if (p.x < -20) p.x = w + 20;
                if (p.x > w + 20) p.x = -20;
                if (p.y < -20) p.y = h + 20;
                if (p.y > h + 20) p.y = -20;

                ctx.beginPath();
                ctx.fillStyle = `rgba(255,255,255,${p.a})`;
                ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx.fill();
            }

            const maxDist = 120;
            for (let i = 0; i < particles.length; i++) {
                for (let j = i + 1; j < particles.length; j++) {
                    const a = particles[i];
                    const b = particles[j];
                    const dx = a.x - b.x;
                    const dy = a.y - b.y;
                    const dist = Math.sqrt(dx * dx + dy * dy);
                    if (dist < maxDist) {
                        const alpha = (1 - dist / maxDist) * 0.22;
                        ctx.strokeStyle = `rgba(167,139,250,${alpha})`;
                        ctx.lineWidth = 1;
                        ctx.beginPath();
                        ctx.moveTo(a.x, a.y);
                        ctx.lineTo(b.x, b.y);
                        ctx.stroke();
                    }
                }
            }

            requestAnimationFrame(tick);
        }

        resize();
        init();
        requestAnimationFrame(tick);
        window.addEventListener('resize', () => { resize(); init(); }, { passive: true });
    }

    // Theme switching removed (single premium theme only)

    // --- THEME SWITCHING (Old + Neon Cyberpunk) ---
    const themes = ['default', 'neon'];
    let currentThemeIndex = 0;
    const themeBtn = document.getElementById('theme-toggle');
    if (themeBtn) {
        const savedTheme = localStorage.getItem('verox-ui-theme');
        if (savedTheme && themes.includes(savedTheme)) {
            currentThemeIndex = themes.indexOf(savedTheme);
            if (savedTheme !== 'default') document.documentElement.setAttribute('data-theme', savedTheme);
        }
        themeBtn.style.display = '';
        themeBtn.addEventListener('click', () => {
            currentThemeIndex = (currentThemeIndex + 1) % themes.length;
            const newTheme = themes[currentThemeIndex];
            if (newTheme === 'default') {
                document.documentElement.removeAttribute('data-theme');
                localStorage.setItem('verox-ui-theme', 'default');
            } else {
                document.documentElement.setAttribute('data-theme', newTheme);
                localStorage.setItem('verox-ui-theme', newTheme);
            }
            notifyTask('Theme changed', newTheme === 'neon' ? 'Neon Cyberpunk enabled.' : 'Default theme enabled.');
        });
    }

    // --- TAB SWITCHING ---
    const navItems = document.querySelectorAll('.nav-links li');
    const tabs = document.querySelectorAll('.tab-content');
    const tokenSelectorWrapper = document.getElementById('global-token-selector-wrapper');

    navItems.forEach(item => {
        item.addEventListener('click', () => {
            const tabName = item.getAttribute('data-tab');

            navItems.forEach(n => n.classList.remove('active'));
            tabs.forEach(t => t.classList.remove('active'));

            item.classList.add('active');
            document.getElementById(tabName).classList.add('active');
        });
    });

    // Quick jump buttons (new UI helpers, no impact on existing handlers)
    document.querySelectorAll('[data-jump]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tabName = btn.getAttribute('data-jump');
            const targetNav = document.querySelector(`.nav-links li[data-tab="${tabName}"]`);
            if (targetNav) targetNav.click();
        });
    });

    // --- API HANDLERS ---
    const API_BASE = '/api';

    async function callApi(endpoint, method = 'GET', data = null) {
        try {
            const options = {
                method,
                headers: { 'Content-Type': 'application/json' }
            };
            if (data) options.body = JSON.stringify(data);

            const response = await fetch(`${API_BASE}${endpoint}`, options);
            return await response.json();
        } catch (error) {
            console.error(`API Error (${endpoint}):`, error);
            return { status: 'error', message: error.message };
        }
    }

    // --- ACTION OVERLAY (start animation until online) ---
    const actionOverlay = document.getElementById('action-overlay');
    const actionTitleEl = document.getElementById('action-title');
    const actionSubEl = document.getElementById('action-sub');
    let pendingStartAnimation = false;
    let pendingStartTimeout = null;

    function notifyTask(title, body) {
        try {
            if (!('Notification' in window)) return;
            if (Notification.permission !== 'granted') return;
            new Notification(title, { body });
        } catch { }
    }

    function showOverlay(title, sub, { sticky = false } = {}) {
        if (!actionOverlay) return;
        if (actionTitleEl && title) actionTitleEl.textContent = title;
        if (actionSubEl && sub) actionSubEl.textContent = sub;
        actionOverlay.classList.add('show');
        if (pendingStartTimeout) clearTimeout(pendingStartTimeout);
        if (!sticky) {
            pendingStartTimeout = setTimeout(() => {
                pendingStartAnimation = false;
                actionOverlay.classList.remove('show');
            }, 1400);
        } else {
            // Safety: never lock the UI forever
            pendingStartTimeout = setTimeout(() => {
                pendingStartAnimation = false;
                actionOverlay.classList.remove('show');
            }, 22000);
        }

        notifyTask(title || 'Task', sub || '');
    }

    function hideStartOverlay() {
        pendingStartAnimation = false;
        if (pendingStartTimeout) clearTimeout(pendingStartTimeout);
        pendingStartTimeout = null;
        actionOverlay?.classList.remove('show');
    }

    // Refresh Stats
    async function updateStats() {
        const stats = await callApi('/stats');
        if (stats) {
            document.getElementById('stat-total').textContent = stats.total_tokens || 0;
            document.getElementById('stat-online').textContent = stats.online_bots || 0;
            document.getElementById('stat-guilds').textContent = stats.guilds || 0;

            // If user clicked "Start All" while offline, hide the overlay once bots come online.
            const onlineCount = Number(stats.online_bots || 0);
            if (pendingStartAnimation && onlineCount > 0) {
                hideStartOverlay();
            }

            if (stats.bots) {
                // Generate a "state string" to see if anything changed (names or online status)
                const newStateStr = stats.bots.map(b => `${b.index}:${b.tag}:${b.online}`).join('|');

                // Populate Global Checkboxes
                const globalContainer = document.getElementById('global-tokens-container');
                if (globalContainer && globalContainer.getAttribute('data-state') !== newStateStr) {
                    const savedChecked = Array.from(globalContainer.querySelectorAll('input:checked')).map(cb => cb.value);
                    globalContainer.innerHTML = '';
                    stats.bots.forEach(bot => {
                        const label = document.createElement('label');
                        label.className = 'token-checkbox-item checkbox-container';

                        const cb = document.createElement('input');
                        cb.type = 'checkbox';
                        cb.value = bot.index;
                        if (savedChecked.includes(bot.index.toString())) cb.checked = true;

                        const checkmark = document.createElement('span');
                        checkmark.className = 'checkmark';

                        const text = document.createElement('span');
                        text.textContent = bot.tag;
                        text.style.marginLeft = '30px';

                        label.appendChild(cb);
                        label.appendChild(checkmark);
                        label.appendChild(text);
                        globalContainer.appendChild(label);

                        cb.addEventListener('change', () => {
                            const count = document.querySelectorAll('#global-tokens-container input[type="checkbox"]:checked').length;
                            document.getElementById('selected-tokens-count').textContent = count;
                        });
                    });
                    globalContainer.setAttribute('data-state', newStateStr);
                }
            }
        }
    }

    // Refresh Logs
    async function updateLogs() {
        const data = await callApi('/logs');
        if (data && data.logs) {
            const logContainer = document.getElementById('terminal-logs');
            const shouldScroll = logContainer.scrollTop + logContainer.clientHeight === logContainer.scrollHeight;

            logContainer.innerHTML = data.logs.join('');

            if (shouldScroll) {
                logContainer.scrollTop = logContainer.scrollHeight;
            }
        }
    }

    // Initial load and intervals
    updateStats();
    updateLogs();
    setInterval(updateStats, 3000);
    setInterval(updateLogs, 2000);


    // --- GLOBAL TOKEN SELECTOR UI HANDLERS ---
    document.getElementById('select-all-tokens-btn')?.addEventListener('click', () => {
        const cbs = document.querySelectorAll('#global-tokens-container input[type="checkbox"]');
        cbs.forEach(cb => cb.checked = true);
        document.getElementById('selected-tokens-count').textContent = Array.from(cbs).filter(cb => cb.checked).length;
        // Lightweight task animation
        document.getElementById('action-overlay')?.classList.add('show');
        document.getElementById('action-title') && (document.getElementById('action-title').textContent = 'Tokens selected');
        document.getElementById('action-sub') && (document.getElementById('action-sub').textContent = 'Select all applied.');
        setTimeout(() => document.getElementById('action-overlay')?.classList.remove('show'), 800);
    });

    document.getElementById('clear-selected-tokens-btn')?.addEventListener('click', () => {
        const cbs = document.querySelectorAll('#global-tokens-container input[type="checkbox"]');
        cbs.forEach(cb => cb.checked = false);
        document.getElementById('selected-tokens-count').textContent = '0';
        document.getElementById('action-overlay')?.classList.add('show');
        document.getElementById('action-title') && (document.getElementById('action-title').textContent = 'Tokens cleared');
        document.getElementById('action-sub') && (document.getElementById('action-sub').textContent = 'Selection reset.');
        setTimeout(() => document.getElementById('action-overlay')?.classList.remove('show'), 800);
    });

    document.getElementById('select-random-tokens-btn')?.addEventListener('click', () => {
        const cbs = Array.from(document.querySelectorAll('#global-tokens-container input[type="checkbox"]'));
        cbs.forEach(cb => cb.checked = false);
        const count = parseInt(document.getElementById('random-count-input').value) || 0;
        const shuffled = cbs.sort(() => 0.5 - Math.random());
        shuffled.slice(0, count).forEach(cb => cb.checked = true);
        document.getElementById('selected-tokens-count').textContent = document.querySelectorAll('#global-tokens-container input[type="checkbox"]:checked').length;
    });

    document.getElementById('select-first-n-btn')?.addEventListener('click', () => {
        const cbs = Array.from(document.querySelectorAll('#global-tokens-container input[type="checkbox"]'));
        cbs.forEach(cb => cb.checked = false);
        const count = parseInt(document.getElementById('random-count-input').value) || 0;
        cbs.slice(0, count).forEach(cb => cb.checked = true);
        document.getElementById('selected-tokens-count').textContent = document.querySelectorAll('#global-tokens-container input[type="checkbox"]:checked').length;
    });

    // VC Speed Selector
    document.querySelectorAll('#vc-speed-selector .speed-option').forEach(opt => {
        opt.addEventListener('click', () => {
            document.querySelectorAll('#vc-speed-selector .speed-option').forEach(o => o.classList.remove('active'));
            opt.classList.add('active');
        });
    });

    function getVCSpeed() {
        return document.querySelector('#vc-speed-selector .speed-option.active')?.dataset.speed || 'safe';
    }

    // Helper to get targets from global checkboxes
    function getTargets() {
        const checked = Array.from(document.querySelectorAll('#global-tokens-container input[type="checkbox"]:checked'));
        if (checked.length > 0) {
            return { targetBot: null, targetBots: checked.map(cb => cb.value) };
        }
        return { targetBot: 'none', targetBots: null };
    }

    // --- BUTTON CLICKS ---

    // Master Controls
    document.getElementById('start-all').onclick = () => {
        // If nothing is online yet, show a starting animation overlay.
        const currentOnline = Number(document.getElementById('stat-online')?.textContent || 0);
        if (!currentOnline) {
            pendingStartAnimation = true;
            showOverlay('Starting bots…', 'Waiting for bots to come online.', { sticky: true });
        } else {
            showOverlay('Starting bots…', 'Command sent.', { sticky: false });
        }
        callApi('/start', 'POST', { targetBot: 'all', targetBots: null });
    };
    document.getElementById('stop-all').onclick = () => {
        showOverlay('Stopping bots…', 'Command sent.', { sticky: false });
        callApi('/stop', 'POST', { targetBot: 'all', targetBots: null });
    };
    document.getElementById('refresh-stats').onclick = updateStats;
    document.getElementById('force-disconnect').onclick = () => callApi('/music/disconnect', 'POST', { targetBot: 'all' });

    // Voice Controls
    document.getElementById('join-owner').onclick = () => {
        const deaf = document.getElementById('join-deafen').checked;
        const mute = document.getElementById('join-mute').checked;
        const targetsData = getTargets();
        const speed = getVCSpeed();
        showOverlay('Joining VC…', `Mode: Owner • Speed: ${speed}`, { sticky: false });
        callApi('/music/join', 'POST', { type: 'owner', deaf, mute, speed, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };
    document.getElementById('join-id').onclick = () => {
        const id = document.getElementById('voice-channel-id').value;
        const deaf = document.getElementById('join-deafen').checked;
        const mute = document.getElementById('join-mute').checked;
        const targetsData = getTargets();
        const speed = getVCSpeed();
        if (!id) return alert('Please enter a Channel ID');
        showOverlay('Joining VC…', `Mode: Channel ID • Speed: ${speed}`, { sticky: false });
        callApi('/music/join', 'POST', { type: 'id', channel_id: id, deaf, mute, speed, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };
    document.getElementById('follow-owner').onclick = async () => {
        const targetsData = getTargets();
        const res = await callApi('/follow/toggle', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        const btn = document.getElementById('follow-owner');
        if (res.enabled) {
            btn.classList.add('active-btn');
            btn.innerHTML = '<i class="fas fa-pause"></i> Stop Following';
        } else {
            btn.classList.remove('active-btn');
            btn.innerHTML = '<i class="fas fa-walking"></i> Follow Owner';
        }
    };
    document.getElementById('leave-vc').onclick = () => {
        const targetsData = getTargets();
        const speed = getVCSpeed();
        showOverlay('Leaving VC…', `Speed: ${speed}`, { sticky: false });
        callApi('/music/disconnect', 'POST', { speed, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };
    document.getElementById('fix-playback').onclick = () => callApi('/music/fix', 'POST');

    // Music Player
    document.getElementById('play-music').onclick = () => {
        const query = document.getElementById('music-query').value;
        const targetsData = getTargets();
        if (!query) return alert('Enter a song name or URL');
        showOverlay('Playing music…', 'Searching & queuing track.', { sticky: false });
        callApi('/music/play', 'POST', { query, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    document.getElementById('skip-music').onclick = () => {
        const targetsData = getTargets();
        callApi('/music/skip', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    document.getElementById('seek-back').onclick = () => {
        const targetsData = getTargets();
        callApi('/music/seek', 'POST', { offset: -10000, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots }); // Backward 10 seconds
    };

    document.getElementById('seek-forward').onclick = () => {
        const targetsData = getTargets();
        callApi('/music/seek', 'POST', { offset: 10000, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots }); // Forward 10 seconds
    };

    document.getElementById('loop-music').onclick = (e) => {
        const btn = e.currentTarget;
        const currentLoop = btn.getAttribute('data-loop') === 'true';
        const newLoop = !currentLoop;

        btn.setAttribute('data-loop', newLoop.toString());
        btn.innerHTML = `<i class="fas fa-redo"></i> Loop: ${newLoop ? 'On' : 'Off'}`;
        btn.className = newLoop ? 'btn btn-success' : 'btn btn-secondary';

        const targetsData = getTargets();
        callApi('/music/loop', 'POST', { loop: newLoop, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    document.getElementById('stop-music').onclick = () => {
        const targetsData = getTargets();
        showOverlay('Stopping music…', 'Command sent.', { sticky: false });
        callApi('/music/stop', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    document.getElementById('pause-music').onclick = async (e) => {
        const btn = e.currentTarget;
        const currentPaused = btn.getAttribute('data-paused') === 'true';
        const newPaused = !currentPaused;
        const targetsData = getTargets();

        const endpoint = newPaused ? '/music/pause' : '/music/resume';
        const res = await callApi(endpoint, 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });

        if (res.status === 'success') {
            btn.setAttribute('data-paused', newPaused.toString());
            btn.innerHTML = newPaused ? '<i class="fas fa-play"></i> Resume' : '<i class="fas fa-pause"></i> Pause';
            btn.className = newPaused ? 'btn btn-success' : 'btn btn-secondary';
        }
    };

    document.getElementById('set-volume').onclick = () => {
        const volume = document.getElementById('music-volume').value;
        const targetsData = getTargets();
        callApi('/music/volume', 'POST', { volume: parseInt(volume), targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    document.querySelectorAll('.filter-btn').forEach(btn => {
        btn.onclick = () => {
            const filter = btn.getAttribute('data-filter');
            const targetsData = getTargets();
            callApi('/music/filter', 'POST', { filter, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        };
    });

    document.querySelectorAll('.join-owner-music').forEach(btn => {
        btn.onclick = () => {
            const deaf = document.getElementById('music-deafen').checked;
            const mute = document.getElementById('music-mute').checked;
            const targetsData = getTargets();
            callApi('/music/join', 'POST', { type: 'owner', deaf, mute, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        };
    });

    document.querySelectorAll('.join-id-music').forEach(btn => {
        btn.onclick = () => {
            const id = document.getElementById('music-channel-id').value;
            const deaf = document.getElementById('music-deafen').checked;
            const mute = document.getElementById('music-mute').checked;
            const targetsData = getTargets();
            if (!id) return alert('Please enter a Channel ID');
            callApi('/music/join', 'POST', { type: 'id', channel_id: id, deaf, mute, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        };
    });

    document.querySelectorAll('.follow-owner-music').forEach(btn => {
        btn.onclick = async () => {
            const targetsData = getTargets();
            const res = await callApi('/follow/toggle', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
            // Update all follow buttons
            document.querySelectorAll('#follow-owner, .follow-owner-music').forEach(b => {
                if (res.enabled) {
                    b.classList.add('active-btn');
                    b.innerHTML = '<i class="fas fa-pause"></i> Stop Following';
                } else {
                    b.classList.remove('active-btn');
                    b.innerHTML = '<i class="fas fa-walking"></i> Follow Owner';
                }
            });
        };
    });

    document.querySelectorAll('.leave-vc-music').forEach(btn => {
        btn.onclick = () => {
            const targetsData = getTargets();
            callApi('/music/disconnect', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        };
    });

    // Spammer
    document.getElementById('send-once').onclick = () => {
        const channelId = document.getElementById('spam-channel-id').value;
        const content = document.getElementById('spam-content').value;
        const targetsData = getTargets();
        if (!channelId || !content) return alert('Fill channel ID and message');
        callApi('/message/send', 'POST', { channel_id: channelId, content, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    document.getElementById('start-spam').onclick = () => {
        const channelId = document.getElementById('spam-channel-id').value;
        const content = document.getElementById('spam-content').value;
        const interval = document.getElementById('spam-interval').value;
        const targetsData = getTargets();
        if (!channelId || !content) return alert('Fill channel ID and message');
        callApi('/message/send', 'POST', { channel_id: channelId, content, interval, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    document.getElementById('stop-spam').onclick = () => {
        const targetsData = getTargets();
        callApi('/message/stop', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    // Token Manager
    document.getElementById('check-validity').onclick = async () => {
        const btn = document.getElementById('check-validity');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Checking...';

        const res = await callApi('/tokens/check-validity', 'POST');
        alert(`Validity Check Finished!\nValid: ${res.data.valid}\nInvalid: ${res.data.invalid}\nLocked: ${res.data.locked || 0}`);

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    document.getElementById('extract-info').onclick = async () => {
        const btn = document.getElementById('extract-info');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Extracting...';

        const res = await callApi('/tokens/extract');
        alert(res.message);

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    document.getElementById('auto-recover').onclick = async () => {
        if (!confirm("This will attempt to auto-login locked tokens using email/password (9711926400). Continue?")) return;

        const btn = document.getElementById('auto-recover');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Recovering...';

        const res = await callApi('/tokens/auto-recover', 'POST');
        alert(res.message);

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    document.getElementById('start-joiner').onclick = async () => {
        const inviteUrl = document.getElementById('join-invite-url').value;
        if (!inviteUrl) return alert('Please enter an invite link');

        const btn = document.getElementById('start-joiner');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Joining...';

        const targetsData = getTargets();
        const res = await callApi('/server/join', 'POST', { invite_url: inviteUrl, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        alert(res.message);

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    document.getElementById('send-friend-request').onclick = async () => {
        const targetUser = document.getElementById('adv-spam-target-user').value;
        if (!targetUser) return alert('Please enter a Target User ID or Username');

        const btn = document.getElementById('send-friend-request');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending Requests...';

        const targetsData = getTargets();
        const res = await callApi('/tokens/friend-request', 'POST', { targetUser, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        alert(res.message);

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    document.getElementById('send-dm-spam').onclick = async () => {
        const targetUser = document.getElementById('adv-spam-target-user').value;
        const content = document.getElementById('adv-spam-content').value;

        if (!targetUser) return alert('Please enter a Target User ID or Username');
        if (!content) return alert('Please enter message content for DM Spam');

        const btn = document.getElementById('send-dm-spam');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Spawning DMs...';

        const targetsData = getTargets();
        const res = await callApi('/tokens/dm-spam', 'POST', { targetUser, content, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        alert(res.message);

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    document.querySelectorAll('.profile-action').forEach(btn => {
        btn.onclick = () => {
            const field = btn.getAttribute('data-field');
            const mode = btn.getAttribute('data-mode');
            let value = '';

            if (mode === 'set') {
                if (field === 'bio') value = document.getElementById('custom-bio').value;
                if (field === 'global_name') value = document.getElementById('custom-name').value;
                if (field === 'pronouns') value = document.getElementById('custom-pronouns').value;
                if (field === 'custom_status') value = document.getElementById('custom-status').value;
                if (!value) return alert(`Please enter a value for ${field}`);
            }

            const targetsData = getTargets();
            callApi('/profile/update', 'POST', { field, mode, value, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        };
    });

    document.getElementById('set-random-avatar').onclick = () => {
        const targetsData = getTargets();
        callApi('/profile/avatar', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    document.getElementById('humanize-all').onclick = () => {
        const targetsData = getTargets();
        callApi('/profile/humanize', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    // Custom Avatar Select
    async function loadAvatarList() {
        const res = await callApi('/profile/avatars/list');
        const select = document.getElementById('avatar-list-select');
        if (res.status === 'success' && select) {
            select.innerHTML = '<option value="">Select Local Avatar...</option>';
            res.files.forEach(file => {
                const opt = document.createElement('option');
                opt.value = file;
                opt.textContent = file;
                select.appendChild(opt);
            });
        }
    }
    loadAvatarList();

    document.getElementById('set-specific-avatar').onclick = async () => {
        const value = document.getElementById('avatar-list-select').value;
        if (!value) return alert('Select an avatar from the list');
        const targetsData = getTargets();
        const res = await callApi('/profile/avatar/set', 'POST', { type: 'file', value, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        alert(res.message);
    };

    document.getElementById('set-avatar-url').onclick = async () => {
        const value = document.getElementById('avatar-url-input').value;
        if (!value) return alert('Enter an image URL');
        const targetsData = getTargets();
        const res = await callApi('/profile/avatar/set', 'POST', { type: 'url', value, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        alert(res.message);
    };

    // Settings & RPC
    document.getElementById('update-status').onclick = () => {
        const status = document.getElementById('rpc-status').value;
        const type = document.getElementById('rpc-type').value;
        const text = document.getElementById('rpc-text').value;
        const targetsData = getTargets();
        callApi('/status', 'POST', { status, type, text, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    // --- CUSTOM AUDIO PLAYER LOGIC ---
    async function loadAudioList() {
        const res = await callApi('/audio/list');
        const select = document.getElementById('audio-file-list');
        if (res.status === 'success' && select) {
            select.innerHTML = '<option value="">Select Audio File...</option>';
            res.files.forEach(file => {
                const opt = document.createElement('option');
                opt.value = file;
                opt.textContent = file;
                select.appendChild(opt);
            });
        }
    }
    loadAudioList();

    // File selection UI helpers
    const audioUploadInput = document.getElementById('audio-upload-input');
    const browseBtn = document.getElementById('browse-audio-btn');
    const selectedFileName = document.getElementById('selected-file-name');

    if (browseBtn) {
        browseBtn.onclick = () => audioUploadInput.click();
    }

    if (audioUploadInput) {
        audioUploadInput.onchange = () => {
            const file = audioUploadInput.files[0];
            if (file) {
                selectedFileName.textContent = `Selected: ${file.name}`;
            } else {
                selectedFileName.textContent = 'No file selected';
            }
        };
    }

    const uploadBtn = document.getElementById('upload-audio-btn');
    if (uploadBtn) {
        uploadBtn.onclick = async () => {
            const fileInput = document.getElementById('audio-upload-input');
            if (fileInput.files.length === 0) return alert('Please select a file first');

            const formData = new FormData();
            formData.append('audio', fileInput.files[0]);

            const originalText = uploadBtn.innerHTML;
            uploadBtn.disabled = true;
            uploadBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Uploading...';

            try {
                const response = await fetch('/api/audio/upload', {
                    method: 'POST',
                    body: formData
                });
                const res = await response.json();
                if (res.status === 'success') {
                    alert('File uploaded successfully!');
                    loadAudioList();
                    fileInput.value = '';
                    selectedFileName.textContent = 'No file selected';
                } else {
                    alert('Upload failed: ' + res.message);
                }
            } catch (e) {
                console.error('Upload Error:', e);
                alert('Upload error: ' + e.message);
            } finally {
                uploadBtn.disabled = false;
                uploadBtn.innerHTML = originalText;
            }
        };
    }

    document.getElementById('check-guilds').onclick = async () => {
        const targetsData = getTargets();
        const btn = document.getElementById('check-guilds');
        const resultDiv = document.getElementById('guild-check-result');

        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Checking...';

        const res = await callApi('/tokens/guilds', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        btn.disabled = false;
        btn.innerHTML = '<i class="fas fa-list-ul"></i> Check Joined Servers';

        if (res.status === 'success') {
            resultDiv.style.display = 'block';
            resultDiv.innerHTML = res.results.map(r => `
                <div style="margin-bottom: 8px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 5px;">
                    <strong>Bot ${r.bot} (${r.status}):</strong><br>
                    ${r.guilds.length > 0 ? r.guilds.map(g => `<span title="${g.id}">${g.name}</span>`).join(', ') : '<em>No servers found</em>'}
                </div>
            `).join('');
        }
    };
    document.getElementById('play-custom-audio').onclick = () => {
        const file = document.getElementById('audio-file-list').value;
        const targetsData = getTargets();
        if (!file) return alert('Please select an audio file');
        const vol = document.getElementById('custom-audio-volume').value;
        callApi('/audio/play', 'POST', { file, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots, volume: vol });
    };

    document.getElementById('stop-custom-audio').onclick = () => {
        const targetsData = getTargets();
        callApi('/audio/stop', 'POST', { targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
    };

    const setCustomVolBtn = document.getElementById('set-custom-audio-volume');
    if (setCustomVolBtn) {
        setCustomVolBtn.onclick = () => {
            const vol = document.getElementById('custom-audio-volume').value;
            const targetsData = getTargets();
            callApi('/audio/volume', 'POST', { volume: vol, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        };
    }

    document.querySelectorAll('.custom-audio-filter-btn').forEach(btn => {
        btn.onclick = () => {
            const filter = btn.getAttribute('data-filter');
            const targetsData = getTargets();
            callApi('/audio/filter', 'POST', { filter, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        };
    });

    // Mass Reaction Handlers
    document.getElementById('add-reactions').onclick = async () => {
        const channel_id = document.getElementById('reaction-channel-id').value;
        const message_id = document.getElementById('reaction-message-id').value;
        const emojis = document.getElementById('reaction-emojis').value;
        const targetsData = getTargets();

        if (!channel_id || !message_id || !emojis) return alert('Please fill Channel ID, Message ID and Emoji(s)');

        const btn = document.getElementById('add-reactions');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Adding...';

        const res = await callApi('/reactions/add', 'POST', { channel_id, message_id, emojis, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        alert(res.message);

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    document.getElementById('copy-reactions').onclick = async () => {
        const channel_id = document.getElementById('reaction-channel-id').value;
        const message_id = document.getElementById('reaction-message-id').value;
        const targetsData = getTargets();

        if (!channel_id || !message_id) return alert('Please fill Channel ID and Message ID');

        const btn = document.getElementById('copy-reactions');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Copying...';

        const res = await callApi('/reactions/copy', 'POST', { channel_id, message_id, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        alert(res.message);

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    document.getElementById('remove-reactions').onclick = async () => {
        const channel_id = document.getElementById('reaction-channel-id').value;
        const message_id = document.getElementById('reaction-message-id').value;
        const targetsData = getTargets();

        if (!channel_id || !message_id) return alert('Please fill Channel ID and Message ID');

        const btn = document.getElementById('remove-reactions');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Removing...';

        const res = await callApi('/reactions/remove', 'POST', { channel_id, message_id, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        alert(res.message);

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    // TTS Control
    document.getElementById('send-tts').onclick = async () => {
        const text = document.getElementById('tts-content').value;
        if (!text) return alert('Please enter some text');

        const btn = document.getElementById('send-tts');
        const originalText = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Speaking...';

        const res = await callApi('/tts', 'POST', { text });
        if (res.status === 'success') {
            document.getElementById('tts-content').value = '';
        } else {
            alert(res.message);
        }

        btn.disabled = false;
        btn.innerHTML = originalText;
    };

    // Music Timeline Logic
    const timelineContainer = document.getElementById('timeline-container');
    const timeline = document.getElementById('music-timeline');
    const timeCurrent = document.getElementById('time-current');
    const timeTotal = document.getElementById('time-total');
    const nowPlayingText = document.getElementById('now-playing-text');
    let isDraggingTimeline = false;
    let currentDuration = 0;

    function formatTime(ms) {
        if (!ms || isNaN(ms)) return '0:00';
        const totalSeconds = Math.floor(ms / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return `${minutes}:${seconds.toString().padStart(2, '0')}`;
    }

    timeline.addEventListener('mousedown', () => isDraggingTimeline = true);
    timeline.addEventListener('mouseup', () => isDraggingTimeline = false);
    timeline.addEventListener('touchstart', () => isDraggingTimeline = true);
    timeline.addEventListener('touchend', () => isDraggingTimeline = false);

    timeline.addEventListener('change', () => {
        if (currentDuration > 0) {
            const percentage = timeline.value;
            const targetPosition = Math.floor((percentage / 100) * currentDuration);
            const targetsData = getTargets();
            callApi('/music/seek', 'POST', { position: targetPosition, targetBot: targetsData.targetBot, targetBots: targetsData.targetBots });
        }
    });

    setInterval(async () => {
        try {
            const targetsData = getTargets();
            const res = await fetch(`/api/music/state?targetBot=${targetsData.targetBot || ''}&targetBots=${targetsData.targetBots ? targetsData.targetBots.join(',') : ''}`);
            const data = await res.json();

            if (data.title) {
                timelineContainer.style.display = 'block';
                nowPlayingText.innerText = data.title;
                currentDuration = data.duration;

                timeTotal.innerText = formatTime(data.duration);
                timeCurrent.innerText = formatTime(data.position);

                if (!isDraggingTimeline) {
                    const percentage = (data.position / data.duration) * 100;
                    timeline.value = isNaN(percentage) ? 0 : percentage;
                }

                // Sync Pause/Resume Button State
                const pauseBtn = document.getElementById('pause-music');
                if (pauseBtn) {
                    const isPaused = data.isPaused || false;
                    pauseBtn.setAttribute('data-paused', isPaused.toString());
                    pauseBtn.innerHTML = isPaused ? '<i class="fas fa-play"></i> Resume' : '<i class="fas fa-pause"></i> Pause';
                    pauseBtn.className = isPaused ? 'btn btn-success' : 'btn btn-secondary';
                }
            } else {
                timelineContainer.style.display = 'none';
            }
        } catch (e) { }
    }, 2000);
});
