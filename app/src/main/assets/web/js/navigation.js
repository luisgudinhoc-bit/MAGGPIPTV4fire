/**
 * Spatial Navigation & Samsung Tizen TV Remote Controller Manager
 * Ultra-Optimized for 60fps responsiveness on low-power TV CPUs
 * Dual-Mode TV Experience:
 * - NETFLIX / PRIME VIDEO Style for VOD (Películas & Series)
 * - TOTALPLAY Style for Live TV (Canales en Vivo)
 */
'use strict';

function SpatialNavigation() {
    this.currentFocus = null;
    this.listeners = [];
    this.isTizen = typeof window.tizen !== 'undefined';
    this.isAndroid = typeof window.AndroidPlayer !== 'undefined';
    this.backHandlers = [];

    this.initTizenKeys();
    this.bindEvents();
}

SpatialNavigation.prototype.initTizenKeys = function() {
    if (this.isTizen && window.tizen.tvinputdevice) {
        try {
            var keys = [
                'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
                'MediaPlayPause', 'ChannelUp', 'ChannelDown', '0', '1', '2', '3', '4',
                '5', '6', '7', '8', '9', 'Info', 'ColorF0Red', 'ColorF1Green',
                'ColorF2Yellow', 'ColorF3Blue'
            ];
            for (var i = 0; i < keys.length; i++) {
                try {
                    window.tizen.tvinputdevice.registerKey(keys[i]);
                } catch (e) {}
            }
        } catch (e) {
            console.warn('Tizen key registration error:', e);
        }
    }
};

SpatialNavigation.prototype.bindEvents = function() {
    var self = this;
    window.addEventListener('keydown', function(e) {
        self.handleKeyDown(e);
    });

    document.addEventListener('click', function(e) {
        var focusable = e.target.closest('.focusable');
        if (focusable) {
            self.setFocus(focusable, false);
        }
    });

    // Support PC Mouse Side "Back" button (button 3) anywhere in the app
    window.addEventListener('mouseup', function(e) {
        if (e.button === 3) {
            e.preventDefault();
            e.stopPropagation();
            self.triggerBack();
        }
    });
};

SpatialNavigation.prototype.triggerBack = function() {
    var playerView = document.getElementById('player-view');
    if (playerView && playerView.classList.contains('active') && window.player) {
        window.player.handleBack();
        return;
    }

    if (this.backHandlers.length > 0) {
        for (var i = this.backHandlers.length - 1; i >= 0; i--) {
            var handled = this.backHandlers[i]();
            if (handled !== false) return;
        }
    }

    if (this.isTizen) {
        try {
            window.tizen.application.getCurrentApplication().exit();
        } catch (err) {}
    } else if (this.isAndroid && window.AndroidPlayer && window.AndroidPlayer.exitApp) {
        try {
            window.AndroidPlayer.exitApp();
        } catch (err) {}
    }
};

SpatialNavigation.prototype.pushBackHandler = function(fn) {
    this.backHandlers.push(fn);
};

SpatialNavigation.prototype.popBackHandler = function() {
    return this.backHandlers.pop();
};

SpatialNavigation.prototype.handleKeyDown = function(e) {
    var key = e.keyCode || e.which;
    if (key === 23) key = 13; // Normalize Android DPAD_CENTER to Enter/OK

    // =========================================================
    // 1. Remote Return / Back Key (Tizen 10009, Escape 27, Backspace 8)
    // =========================================================
    if (key === 10009 || key === 27 || (key === 8 && document.activeElement.tagName !== 'INPUT')) {
        // On PC inside Global Search modal: Backspace deletes 1 char if query has text
        var sModal = document.getElementById('search-modal');
        if (key === 8 && !this.isTizen && sModal && sModal.classList.contains('active') && window.app && window.app.gSearchQuery) {
            e.preventDefault();
            window.app.backspaceGlobalSearch();
            return;
        }

        e.preventDefault();
        e.stopPropagation();
        this.triggerBack();
        return;
    }

    // =========================================================
    // 2. PLAYER VIEW CONTROLLER (TOTALPLAY LIVE & NETFLIX VOD)
    // =========================================================
    var pView = document.getElementById('player-view');
    if (pView && pView.classList.contains('active') && window.player) {
        if (window.player.isLive) {
            if (this.handleLivePlayerKey(e, key)) return;
        } else {
            if (this.handleVodPlayerKey(e, key)) return;
        }
    }

    // =========================================================
    // 2B. GLOBAL SEARCH MODAL SHORTCUTS (Red key 403 / Yellow 405 / PC typing)
    // =========================================================
    var searchModal = document.getElementById('search-modal');
    if (searchModal && searchModal.classList.contains('active')) {
        if (key === 405 || key === 46) { // Yellow or Delete -> backspace
            e.preventDefault();
            if (window.app && window.app.backspaceGlobalSearch) {
                window.app.backspaceGlobalSearch();
            }
            return;
        }
        if (!this.isTizen && !e.ctrlKey && !e.altKey && !e.metaKey) {
            if ((key >= 65 && key <= 90) || (key >= 48 && key <= 57)) {
                e.preventDefault();
                if (window.app && window.app.pressGlobalSearchKey) {
                    window.app.pressGlobalSearchKey(String.fromCharCode(key));
                }
                return;
            }
            if (key === 32) {
                e.preventDefault();
                if (window.app && window.app.pressGlobalSearchKey) {
                    window.app.pressGlobalSearchKey('ESPACIO');
                }
                return;
            }
        }
    } else if (key === 403 && (!pView || !pView.classList.contains('active'))) {
        // Red key in main view opens Global TV Search
        e.preventDefault();
        if (window.app && window.app.openGlobalSearch) {
            window.app.openGlobalSearch();
        }
        return;
    } else if (!this.isTizen && key === 70 && document.activeElement.tagName !== 'INPUT' && !e.ctrlKey && !e.altKey) {
        // PC shortcut 'F' -> toggle fullscreen
        e.preventDefault();
        if (window.player && window.player.toggleFullscreen) {
            window.player.toggleFullscreen();
        }
        return;
    }

    // =========================================================
    // 3. CHANNEL UP / DOWN (Non-player views fallback)
    // =========================================================
    if (key === 427 || key === 33) { this.emit('channelup'); return; }
    if (key === 428 || key === 34) { this.emit('channeldown'); return; }

    // =========================================================
    // 4. ENTER / SELECT (Non-player views)
    // =========================================================
    if (key === 13) {
        if (this.currentFocus) {
            this.currentFocus.click();
            this.emit('select', this.currentFocus);
        }
        return;
    }

    // =========================================================
    // 5. ARROW NAVIGATION (Non-player views: login, main grid, series modal)
    // =========================================================
    var direction = null;
    if (key === 37) direction = 'left';
    else if (key === 38) direction = 'up';
    else if (key === 39) direction = 'right';
    else if (key === 40) direction = 'down';

    if (direction) {
        if (this.currentFocus && this.currentFocus.tagName === 'INPUT' && (direction === 'left' || direction === 'right')) {
            return;
        }
        e.preventDefault();
        this.navigate(direction);
    }
};

/* ==========================================================
   LIVE TV REMOTE CONTROLLER (Totalplay Style)
   ========================================================== */
SpatialNavigation.prototype.handleLivePlayerKey = function(e, key) {
    var player = window.player;
    var liveGuide = document.getElementById('live-quick-guide');
    var isGuideOpen = liveGuide && liveGuide.classList.contains('active');

    // 1. Channel Up / Down keys (Tizen 427/33, 428/34) -> Instant Zapping
    if (key === 427 || key === 33) {
        e.preventDefault();
        e.stopPropagation();
        if (window.app) window.app.zap(1);
        player.showLiveBanner(3500);
        return true;
    }
    if (key === 428 || key === 34) {
        e.preventDefault();
        e.stopPropagation();
        if (window.app) window.app.zap(-1);
        player.showLiveBanner(3500);
        return true;
    }

    // 2. Numeric keys 0-9 (Direct channel dialing)
    if ((key >= 48 && key <= 57) || (key >= 96 && key <= 105)) {
        e.preventDefault();
        e.stopPropagation();
        var digit = (key >= 96 && key <= 105) ? (key - 96) : (key - 48);
        player.handleNumberInput(digit);
        return true;
    }

    // 3. Dedicated Play / Pause (415, 19, 179, 32)
    if (key === 415 || key === 19 || key === 179 || (key === 32 && !isGuideOpen)) {
        e.preventDefault();
        e.stopPropagation();
        player.togglePlayPause();
        return true;
    }

    // 3B. Blue / Info Key (406, 457) -> Toggle Live EPG Side Panel
    if (key === 406 || key === 457) {
        e.preventDefault();
        e.stopPropagation();
        if (key === 406) {
            player.toggleLiveEpgPanel();
        } else {
            player.toggleLiveBanner();
        }
        return true;
    }

    // 4. Enter / OK (13)
    if (key === 13) {
        e.preventDefault();
        e.stopPropagation();

        if (player.channelDigits) {
            player.submitNumberInput();
            return true;
        }

        if (isGuideOpen) {
            if (this.currentFocus) this.currentFocus.click();
            return true;
        } else {
            player.openLiveGuide();
            return true;
        }
    }

    // 5. Arrow Keys (37=left, 38=up, 39=right, 40=down)
    if (key === 37 || key === 38 || key === 39 || key === 40) {
        e.preventDefault();
        e.stopPropagation();

        if (isGuideOpen) {
            var cur = this.currentFocus;
            if (!cur || !liveGuide.contains(cur)) {
                var first = liveGuide.querySelector('.quick-chan-item.active') || liveGuide.querySelector('.quick-chan-item');
                if (first) this.setFocus(first);
                return true;
            }

            if (cur.classList.contains('quick-chan-item')) {
                if (key === 38) { // Up
                    var prev = cur.previousElementSibling;
                    if (prev && prev.classList.contains('quick-chan-item')) this.setFocus(prev);
                    return true;
                } else if (key === 40) { // Down
                    var next = cur.nextElementSibling;
                    if (next && next.classList.contains('quick-chan-item')) this.setFocus(next);
                    return true;
                } else if (key === 37) { // Left -> Column of Categorías Grandes
                    var activeCat = liveGuide.querySelector('.quick-cat-item.active') || liveGuide.querySelector('.quick-cat-item');
                    if (activeCat) this.setFocus(activeCat);
                    return true;
                } else if (key === 39) { // Right -> Close guide
                    player.closeLiveGuide();
                    return true;
                }
            } else if (cur.classList.contains('quick-cat-item')) {
                if (key === 38) { // Up
                    var prevCat = cur.previousElementSibling;
                    if (prevCat && prevCat.classList.contains('quick-cat-item')) {
                        this.setFocus(prevCat);
                        prevCat.click();
                    }
                    return true;
                } else if (key === 40) { // Down
                    var nextCat = cur.nextElementSibling;
                    if (nextCat && nextCat.classList.contains('quick-cat-item')) {
                        this.setFocus(nextCat);
                        nextCat.click();
                    }
                    return true;
                } else if (key === 39 || key === 13) { // Right or OK -> Column of channels
                    var firstCh = liveGuide.querySelector('.quick-chan-item.active') || liveGuide.querySelector('.quick-chan-item');
                    if (firstCh) this.setFocus(firstCh);
                    return true;
                }
            }
            return true;
        } else {
            // Guide is closed (full screen):
            if (key === 38 || key === 40) {
                // Up / Down opens Totalplay Mini-Guía Lateral to browse without cutting signal
                player.openLiveGuide();
                return true;
            } else if (key === 37 || key === 39) {
                // Left / Right toggles channel banner
                player.toggleLiveBanner();
                return true;
            }
        }
        return true;
    }

    return false;
};

/* ==========================================================
   VOD REMOTE CONTROLLER (Netflix / Prime Video Style)
   ========================================================== */
SpatialNavigation.prototype.handleVodPlayerKey = function(e, key) {
    var player = window.player;
    var vodHud = document.getElementById('player-vod-hud');
    var isHudVisible = vodHud && vodHud.classList.contains('visible');
    var vodDrawer = document.getElementById('vod-episodes-drawer');
    var isDrawerOpen = vodDrawer && vodDrawer.classList.contains('active');
    var trackModal = document.getElementById('track-modal');
    var isTrackModalOpen = trackModal && trackModal.classList.contains('active');

    // 0. Audio & Subtitles track modal open
    if (isTrackModalOpen) {
        if (key === 38) { // Up
            if (this.currentFocus && this.currentFocus.previousElementSibling) {
                this.setFocus(this.currentFocus.previousElementSibling);
            }
            return true;
        } else if (key === 40) { // Down
            if (this.currentFocus && this.currentFocus.nextElementSibling) {
                this.setFocus(this.currentFocus.nextElementSibling);
            }
            return true;
        } else if (key === 13) { // Enter
            if (this.currentFocus) this.currentFocus.click();
            return true;
        }
        return false;
    }

    // 1. In-Player Episodes Drawer open
    if (isDrawerOpen) {
        var epCards = vodDrawer.querySelectorAll('.drawer-ep-card');
        var cIdx = -1;
        for (var k = 0; k < epCards.length; k++) {
            if (epCards[k] === this.currentFocus) { cIdx = k; break; }
        }

        if (key === 37) { // Left
            if (cIdx > 0) this.setFocus(epCards[cIdx - 1]);
            return true;
        } else if (key === 39) { // Right
            if (cIdx >= 0 && cIdx < epCards.length - 1) this.setFocus(epCards[cIdx + 1]);
            return true;
        } else if (key === 38) { // Up -> Close button
            var closeBtn = document.getElementById('btn-close-drawer');
            if (closeBtn) this.setFocus(closeBtn);
            return true;
        } else if (key === 40) { // Down -> back to cards
            if (epCards.length > 0) this.setFocus(epCards[Math.max(0, cIdx)]);
            return true;
        } else if (key === 13) { // Enter
            if (this.currentFocus) this.currentFocus.click();
            return true;
        }
        return true;
    }

    // 2. Dedicated Media Keys
    if (key === 415 || key === 19 || key === 179 || key === 32) {
        e.preventDefault();
        e.stopPropagation();
        player.togglePlayPause();
        return true;
    }
    if (key === 417) {
        e.preventDefault();
        e.stopPropagation();
        player.seekRelative(10);
        return true;
    }
    if (key === 412) {
        e.preventDefault();
        e.stopPropagation();
        player.seekRelative(-10);
        return true;
    }

    // 3. Top Menu Navigation Check (Volver, Episodios, Audio y Subs)
    var backBtn = document.getElementById('vod-btn-back');
    var topEpBtn = document.getElementById('vod-btn-top-episodes');
    var topAudioBtn = document.getElementById('vod-btn-top-audio');
    var topButtons = [backBtn, topEpBtn, topAudioBtn].filter(function(b) {
        return b && b.style.display !== 'none';
    });

    var isFocusInTopMenu = isHudVisible && topButtons.indexOf(this.currentFocus) !== -1;

    // 4. Left Arrow (◀):
    if (key === 37) {
        e.preventDefault();
        e.stopPropagation();

        if (isFocusInTopMenu) {
            var idx = topButtons.indexOf(this.currentFocus);
            if (idx > 0) {
                this.setFocus(topButtons[idx - 1]);
            }
            return true;
        }

        // Standard Netflix: ALWAYS seeks -10 seconds!
        player.seekRelative(-10);
        return true;
    }

    // 5. Right Arrow (▶):
    if (key === 39) {
        e.preventDefault();
        e.stopPropagation();

        if (isFocusInTopMenu) {
            var idx = topButtons.indexOf(this.currentFocus);
            if (idx < topButtons.length - 1) {
                this.setFocus(topButtons[idx + 1]);
            }
            return true;
        }

        // Standard Netflix: ALWAYS seeks +10 seconds!
        player.seekRelative(10);
        return true;
    }

    // 6. Up Arrow (▲):
    if (key === 38) {
        e.preventDefault();
        e.stopPropagation();

        player.showOSD(false);
        if (backBtn) this.setFocus(backBtn);
        return true;
    }

    // 7. Down Arrow (▼):
    if (key === 40) {
        e.preventDefault();
        e.stopPropagation();

        if (isHudVisible) {
            if (isFocusInTopMenu) {
                // Drop focus from top bar to bottom play/pause
                var pBtn = document.getElementById('btn-play-pause');
                if (pBtn) this.setFocus(pBtn);
                return true;
            } else {
                // Down from bottom immediately closes HUD (Netflix standard)!
                player.hideOSD();
                return true;
            }
        } else {
            // Show HUD with play/pause button focused
            player.showOSD(false);
            var pBtn = document.getElementById('btn-play-pause');
            if (pBtn) this.setFocus(pBtn);
            return true;
        }
    }

    // 8. Enter / OK (13):
    if (key === 13) {
        e.preventDefault();
        e.stopPropagation();

        if (!isHudVisible) {
            // Clean screen: OK toggles Play / Pause directly!
            player.togglePlayPause();
            return true;
        } else {
            // HUD visible:
            if (this.currentFocus === backBtn) {
                if (window.app && window.app.closePlayer) window.app.closePlayer();
                return true;
            } else if (this.currentFocus === topEpBtn || this.currentFocus === document.getElementById('btn-player-episodes')) {
                player.toggleEpisodesDrawer();
                return true;
            } else if (this.currentFocus === topAudioBtn || this.currentFocus === document.getElementById('btn-audio')) {
                player.openTrackSelector('audio');
                return true;
            } else if (this.currentFocus === document.getElementById('btn-next-ep')) {
                if (player.onNextEpisode) player.onNextEpisode();
                return true;
            } else if (this.currentFocus === document.getElementById('btn-rewind')) {
                player.seekRelative(-10);
                return true;
            } else if (this.currentFocus === document.getElementById('btn-forward')) {
                player.seekRelative(10);
                return true;
            } else {
                // Default: toggle Play / Pause!
                player.togglePlayPause();
                return true;
            }
        }
    }

    return false;
};

SpatialNavigation.prototype.setFocus = function(el, shouldScroll) {
    if (shouldScroll === undefined) shouldScroll = true;
    if (!el) return;

    if (this.currentFocus && this.currentFocus !== el) {
        this.currentFocus.classList.remove('focused');
        this.currentFocus.blur();
    }
    this.currentFocus = el;
    el.classList.add('focused');
    try {
        el.focus({ preventScroll: true });
    } catch (e) {
        el.focus();
    }

    if (shouldScroll) {
        try {
            el.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
        } catch (e) {
            try {
                el.scrollIntoView(false);
            } catch (err) {}
        }
    }
    this.emit('focus', el);
};

SpatialNavigation.prototype.getDefaultFocus = function() {
    var playerView = document.getElementById('player-view');
    if (playerView && playerView.classList.contains('active')) {
        if (window.player && window.player.isLive) {
            return document.querySelector('#quick-channels-list .quick-chan-item');
        }
        return document.getElementById('btn-play-pause');
    }
    var modal = document.querySelector('.modal-backdrop.active');
    if (modal) {
        if (modal.id === 'vod-modal') return document.getElementById('btn-vod-play');
        if (modal.id === 'series-modal') return document.querySelector('#episodes-list .episode-item') || document.getElementById('btn-close-series');
        if (modal.id === 'search-modal') return document.querySelector('#gsearch-keyboard .kb-key');
        return modal.querySelector('.focusable');
    }
    return document.querySelector('#channel-grid .channel-card') ||
           document.querySelector('#category-list .category-item.active') ||
           document.querySelector('#category-list .category-item') ||
           document.querySelector('.tab-btn.active');
};

SpatialNavigation.prototype.navigate = function(direction) {
    var cur = this.currentFocus;

    if (!cur || !document.body.contains(cur)) {
        var defaultEl = this.getDefaultFocus();
        if (defaultEl) this.setFocus(defaultEl);
        return;
    }

    // =========================================================
    // CHANNEL / STREAM GRID NAVIGATION (Instant O(1))
    // =========================================================
    var card = cur.closest('.channel-card');
    if (card) {
        var grid = document.getElementById('channel-grid');
        if (grid) {
            var cards = grid.getElementsByClassName('channel-card');
            var idx = -1;
            for (var i = 0; i < cards.length; i++) {
                if (cards[i] === card) { idx = i; break; }
            }

            if (idx !== -1 && cards.length > 0) {
                var cols = 1;
                var firstTop = cards[0].offsetTop;
                for (var c = 1; c < cards.length; c++) {
                    if (Math.abs(cards[c].offsetTop - firstTop) < 10) {
                        cols++;
                    } else {
                        break;
                    }
                }
                cols = Math.max(1, cols);

                if (direction === 'left') {
                    if (idx % cols === 0) {
                        var activeCat = document.querySelector('#category-list .category-item.active') ||
                                        document.querySelector('#category-list .category-item');
                        if (activeCat) {
                            this.setFocus(activeCat);
                            return;
                        }
                    }
                    if (idx > 0) {
                        this.setFocus(cards[idx - 1]);
                        return;
                    }
                } else if (direction === 'right') {
                    if (idx + 1 < cards.length) {
                        this.setFocus(cards[idx + 1]);
                        if (idx + 1 >= cards.length - cols * 2 && window.app && window.app.loadMoreStreams) {
                            window.app.loadMoreStreams();
                        }
                        return;
                    }
                } else if (direction === 'down') {
                    var nextIdx = idx + cols;
                    if (nextIdx >= cards.length && window.app && window.app.loadMoreStreams) {
                        window.app.loadMoreStreams();
                        cards = grid.getElementsByClassName('channel-card');
                    }
                    if (nextIdx < cards.length) {
                        this.setFocus(cards[nextIdx]);
                        return;
                    } else if (cards.length > 0 && idx < cards.length - 1) {
                        this.setFocus(cards[cards.length - 1]);
                        return;
                    }
                } else if (direction === 'up') {
                    var prevIdx = idx - cols;
                    if (prevIdx >= 0) {
                        this.setFocus(cards[prevIdx]);
                        return;
                    } else {
                        var activeTab = document.getElementById('search-input') || document.querySelector('.tab-btn.active');
                        if (activeTab) {
                            this.setFocus(activeTab);
                            return;
                        }
                    }
                }
            }
        }
    }

    // 3. Category List Navigation
    var catItem = cur.closest('.category-item');
    if (catItem) {
        if (direction === 'down') {
            var nextCat = catItem.nextElementSibling;
            while (nextCat && !nextCat.classList.contains('category-item')) nextCat = nextCat.nextElementSibling;
            if (nextCat) { this.setFocus(nextCat); return; }
        } else if (direction === 'up') {
            var prevCat = catItem.previousElementSibling;
            while (prevCat && !prevCat.classList.contains('category-item')) prevCat = prevCat.previousElementSibling;
            if (prevCat) {
                this.setFocus(prevCat);
                return;
            } else {
                var activeTab = document.querySelector('.tab-btn.active');
                if (activeTab) { this.setFocus(activeTab); return; }
            }
        } else if (direction === 'right') {
            var firstCard = document.querySelector('#channel-grid .channel-card');
            if (firstCard) { this.setFocus(firstCard); return; }
        }
        return;
    }

    // 3B. Global Search Modal Keyboard & Results Grid
    var gKbKey = cur.closest('.kb-key');
    if (gKbKey) {
        var rowEl = gKbKey.parentElement;
        var rows = document.querySelectorAll('#gsearch-keyboard .kb-row');
        var rIdx = -1, cIdx = -1;
        for (var ri = 0; ri < rows.length; ri++) {
            if (rows[ri] === rowEl) { rIdx = ri; break; }
        }
        var rowKeys = rowEl ? rowEl.querySelectorAll('.kb-key') : [];
        for (var ci = 0; ci < rowKeys.length; ci++) {
            if (rowKeys[ci] === gKbKey) { cIdx = ci; break; }
        }
        if (direction === 'left' && cIdx > 0) {
            this.setFocus(rowKeys[cIdx - 1]);
            return;
        } else if (direction === 'right') {
            if (cIdx < rowKeys.length - 1) {
                this.setFocus(rowKeys[cIdx + 1]);
                return;
            } else {
                var firstRes = document.querySelector('#gsearch-results-grid .gsearch-card');
                if (firstRes) { this.setFocus(firstRes); return; }
            }
        } else if (direction === 'up') {
            if (rIdx > 0) {
                var upKeys = rows[rIdx - 1].querySelectorAll('.kb-key');
                var targetUp = upKeys[Math.min(cIdx, upKeys.length - 1)];
                if (targetUp) { this.setFocus(targetUp); return; }
            } else {
                var activeFilter = document.querySelector('#gsearch-filters .gsearch-filter.active') || document.querySelector('#gsearch-filters .gsearch-filter');
                if (activeFilter) { this.setFocus(activeFilter); return; }
            }
        } else if (direction === 'down' && rIdx < rows.length - 1) {
            var dnKeys = rows[rIdx + 1].querySelectorAll('.kb-key');
            var targetDn = dnKeys[Math.min(cIdx, dnKeys.length - 1)];
            if (targetDn) { this.setFocus(targetDn); return; }
        }
        return;
    }

    var gResCard = cur.closest('.gsearch-card');
    if (gResCard) {
        var gGrid = document.getElementById('gsearch-results-grid');
        if (gGrid) {
            var gCards = gGrid.getElementsByClassName('gsearch-card');
            var gi = -1;
            for (var x = 0; x < gCards.length; x++) {
                if (gCards[x] === gResCard) { gi = x; break; }
            }
            if (gi !== -1) {
                var gCols = 1;
                var gTop = gCards[0].offsetTop;
                for (var gc = 1; gc < gCards.length; gc++) {
                    if (Math.abs(gCards[gc].offsetTop - gTop) < 10) gCols++;
                    else break;
                }
                gCols = Math.max(1, gCols);
                if (direction === 'left') {
                    if (gi % gCols === 0) {
                        var firstKb = document.querySelector('#gsearch-keyboard .kb-key');
                        if (firstKb) { this.setFocus(firstKb); return; }
                    }
                    if (gi > 0) { this.setFocus(gCards[gi - 1]); return; }
                } else if (direction === 'right' && gi + 1 < gCards.length) {
                    this.setFocus(gCards[gi + 1]); return;
                } else if (direction === 'down' && gi + gCols < gCards.length) {
                    this.setFocus(gCards[gi + gCols]); return;
                } else if (direction === 'up') {
                    if (gi - gCols >= 0) { this.setFocus(gCards[gi - gCols]); return; }
                    var closeG = document.getElementById('btn-close-gsearch');
                    if (closeG) { this.setFocus(closeG); return; }
                }
            }
        }
    }

    // 4. Header Navigation (Tabs, Search, Refresh)
    var isHeader = cur.closest('.nav-tabs') || cur.id === 'search-input' || cur.classList.contains('sort-btn') || cur.id === 'btn-open-global-search' || cur.id === 'btn-refresh-list';
    if (isHeader) {
        if (direction === 'down' && cur.closest('.nav-tabs')) {
            var searchInp = document.getElementById('search-input');
            if (searchInp) { this.setFocus(searchInp); return; }
        }
        if (direction === 'down') {
            var activeCat = document.querySelector('#category-list .category-item.active') ||
                            document.querySelector('#category-list .category-item') ||
                            document.querySelector('#channel-grid .channel-card');
            if (activeCat) { this.setFocus(activeCat); return; }
        }
    }

    // 5. Fast Contextual Fallback (Scoped to active container only)
    var activeContainer = cur.closest('.modal-backdrop.active, .track-selector, .view.active') || document.body;
    var focusables = activeContainer.querySelectorAll('.focusable');
    if (focusables.length <= 1) return;

    var curRect = cur.getBoundingClientRect();
    var best = null;
    var minD = Infinity;

    for (var k = 0; k < focusables.length; k++) {
        var cand = focusables[k];
        if (cand === cur || cand.disabled || cand.offsetParent === null) continue;
        var r = cand.getBoundingClientRect();
        var cX = curRect.left + curRect.width / 2;
        var cY = curRect.top + curRect.height / 2;
        var tX = r.left + r.width / 2;
        var tY = r.top + r.height / 2;

        var valid = false;
        var pDist = 0, sDist = 0;
        if (direction === 'up' && r.bottom <= curRect.top + 8) {
            valid = true; pDist = curRect.top - r.bottom; sDist = Math.abs(cX - tX);
        } else if (direction === 'down' && r.top >= curRect.bottom - 8) {
            valid = true; pDist = r.top - curRect.bottom; sDist = Math.abs(cX - tX);
        } else if (direction === 'left' && r.right <= curRect.left + 8) {
            valid = true; pDist = curRect.left - r.right; sDist = Math.abs(cY - tY);
        } else if (direction === 'right' && r.left >= curRect.right - 8) {
            valid = true; pDist = r.left - curRect.right; sDist = Math.abs(cY - tY);
        }

        if (valid) {
            var d = pDist + sDist * 1.5;
            if (d < minD) { minD = d; best = cand; }
        }
    }

    if (best) this.setFocus(best);
};

SpatialNavigation.prototype.on = function(event, callback) {
    this.listeners.push({ event: event, callback: callback });
};

SpatialNavigation.prototype.emit = function(event, data) {
    for (var i = 0; i < this.listeners.length; i++) {
        if (this.listeners[i].event === event) {
            this.listeners[i].callback(data);
        }
    }
};

window.nav = new SpatialNavigation();
