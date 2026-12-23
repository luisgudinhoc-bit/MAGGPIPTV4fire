/**
 * MAGG IPTV Main Application Controller
 * Optimized for Tizen 3.0+ (2017+) and all modern devices (2018-2026)
 * Includes "Continuar Viendo", Media Controls & Episode Navigation
 */
'use strict';

function MaggApp() {
    this.currentView = 'login';
    this.currentSection = 'live'; // 'live', 'vod', 'series', 'continue'
    this.categories = [];
    this.selectedCategoryId = null;
    this.rawStreams = [];
    this.displayedStreams = [];
    this.currentStreamIndex = -1;
    this.previousStreamIndex = null;
    this.searchQuery = '';
    this.sortBy = 'default'; // 'default', 'added', 'name'
    this.currentSeriesData = null;
    this.currentEpisodesList = [];
    this.PAGE_SIZE = 40;
    this.loadedCount = 0;

    this.init();
}

MaggApp.prototype.init = function() {
    var self = this;
    this.bindDOM();
    this.setupNavigation();
    this.startHeaderClock();

    // Check if credentials exist
    if (window.api.loadSavedCredentials()) {
        document.getElementById('input-server').value = window.api.server;
        document.getElementById('input-username').value = window.api.username;
        document.getElementById('input-password').value = window.api.password;
        this.handleLogin();
    } else {
        this.switchView('login');
    }

    // Safeguard: Cortar stream inmediatamente al minimizar, cambiar de app o suspender la TV
    document.addEventListener('visibilitychange', function() {
        if (document.hidden) {
            console.log('[App] TV en suspensión o cambio de app: liberando socket IPTV de inmediato');
            if (window.player && window.player.stopPlayback) {
                window.player.stopPlayback();
            }
        }
    });

    window.addEventListener('beforeunload', function() {
        if (window.player && window.player.stopPlayback) {
            window.player.stopPlayback();
        }
    });
};

MaggApp.prototype.bindDOM = function() {
    var self = this;

    // Login button
    document.getElementById('btn-login').addEventListener('click', function() {
        self.handleLogin();
    });

    var btnDemo = document.getElementById('btn-demo');
    if (btnDemo) {
        btnDemo.addEventListener('click', function() {
            self.loadDemoContent();
        });
    }

    // Main section tabs (Live, VOD, Series, Continue, Logout)
    var tabBtns = document.querySelectorAll('.tab-btn');
    for (var i = 0; i < tabBtns.length; i++) {
        tabBtns[i].addEventListener('click', function(e) {
            var section = e.currentTarget.dataset.section;
            if (section === 'logout') {
                self.logout();
            } else if (section) {
                self.switchSection(section);
            }
        });
    }

    // Search input
    var searchInput = document.getElementById('search-input');
    var btnClearSearch = document.getElementById('btn-clear-search');

    if (searchInput) {
        searchInput.addEventListener('input', function(e) {
            self.searchQuery = e.target.value.trim().toLowerCase();
            if (btnClearSearch) {
                btnClearSearch.style.display = self.searchQuery.length > 0 ? 'block' : 'none';
            }
            self.applyFilterAndSort();
        });
    }

    if (btnClearSearch) {
        btnClearSearch.addEventListener('click', function() {
            if (searchInput) searchInput.value = '';
            self.searchQuery = '';
            btnClearSearch.style.display = 'none';
            self.applyFilterAndSort();
            if (searchInput) window.nav.setFocus(searchInput);
        });
    }

    // Sort buttons
    var sortBtns = document.querySelectorAll('.sort-btn');
    for (var s = 0; s < sortBtns.length; s++) {
        sortBtns[s].addEventListener('click', function(e) {
            var all = document.querySelectorAll('.sort-btn');
            for (var k = 0; k < all.length; k++) all[k].classList.remove('active');
            e.currentTarget.classList.add('active');
            self.sortBy = e.currentTarget.dataset.sort;
            self.applyFilterAndSort();
        });
    }

    // Series modal close button
    var btnCloseSeries = document.getElementById('btn-close-series');
    if (btnCloseSeries) {
        btnCloseSeries.addEventListener('click', function() {
            self.closeSeriesDetail();
        });
    }

    // Movie (VOD) modal buttons
    var btnCloseVod = document.getElementById('btn-close-vod');
    if (btnCloseVod) {
        btnCloseVod.addEventListener('click', function() {
            self.closeMovieDetail();
        });
    }
    var btnVodBack = document.getElementById('btn-vod-back');
    if (btnVodBack) {
        btnVodBack.addEventListener('click', function() {
            self.closeMovieDetail();
        });
    }
    var btnVodPlay = document.getElementById('btn-vod-play');
    if (btnVodPlay) {
        btnVodPlay.addEventListener('click', function() {
            self.playCurrentMovie();
        });
    }

    // Global Search modal buttons
    var btnGlobalSearch = document.getElementById('btn-open-global-search');
    if (btnGlobalSearch) {
        btnGlobalSearch.addEventListener('click', function() {
            self.openGlobalSearch();
        });
    }
    var btnCloseGSearch = document.getElementById('btn-close-gsearch');
    if (btnCloseGSearch) {
        btnCloseGSearch.addEventListener('click', function() {
            self.closeGlobalSearch();
        });
    }
    var gFilters = document.querySelectorAll('#gsearch-filters .gsearch-filter');
    for (var f = 0; f < gFilters.length; f++) {
        gFilters[f].addEventListener('click', function(e) {
            self.setGlobalSearchFilter(e.currentTarget.dataset.filter);
        });
    }

    // Refresh cache button
    var btnRefresh = document.getElementById('btn-refresh-list');
    if (btnRefresh) {
        btnRefresh.addEventListener('click', function() {
            if (window.api && window.api.clearCache) window.api.clearCache();
            self.switchSection(self.currentSection || 'live');
        });
    }

    // Dynamic scroll pagination on channel grid
    var gridContainer = document.getElementById('channel-grid');
    if (gridContainer) {
        gridContainer.addEventListener('scroll', function() {
            if (gridContainer.scrollTop + gridContainer.clientHeight >= gridContainer.scrollHeight - 600) {
                self.loadMoreStreams();
            }
        });
    }
};

MaggApp.prototype.setupNavigation = function() {
    var self = this;
    window.nav.on('channelup', function() {
        self.zap(1);
    });
    window.nav.on('channeldown', function() {
        self.zap(-1);
    });
    window.nav.on('focus', function(el) {
        if (self.currentView === 'main' && self.currentSection === 'live' && el && el.classList && el.classList.contains('channel-card')) {
            var idx = parseInt(el.dataset.index, 10);
            if (!isNaN(idx) && self.displayedStreams && self.displayedStreams[idx]) {
                self.updateLiveBrowseEpg(self.displayedStreams[idx]);
            }
        }
    });

    window.nav.pushBackHandler(function() {
        // 1. If track selector modal is open
        var trackModal = document.getElementById('track-modal');
        if (trackModal && trackModal.classList.contains('active')) {
            trackModal.classList.remove('active');
            return true;
        }

        // 2. If inside fullscreen player, back closes player
        if (self.currentView === 'player') {
            self.closePlayer();
            return true;
        }

        // 3. If global search modal is open
        var searchModal = document.getElementById('search-modal');
        if (searchModal && searchModal.classList.contains('active')) {
            self.closeGlobalSearch();
            return true;
        }

        // 4. If VOD movie detail modal is open
        var vodModal = document.getElementById('vod-modal');
        if (vodModal && vodModal.classList.contains('active')) {
            self.closeMovieDetail();
            return true;
        }

        // 5. If series modal is open, back closes series modal
        var seriesModal = document.getElementById('series-modal');
        if (seriesModal && seriesModal.classList.contains('active')) {
            self.closeSeriesDetail();
            return true;
        }

        // 4. If in main view and inside grid, back shifts focus to categories or tabs
        if (self.currentView === 'main') {
            var catItem = document.querySelector('.category-item.active') || document.querySelector('.category-item');
            if (document.activeElement.closest('#channel-grid') || document.activeElement.closest('.search-sort-bar')) {
                if (catItem && self.currentSection !== 'continue') {
                    window.nav.setFocus(catItem);
                    return true;
                } else {
                    var activeTab = document.querySelector('.tab-btn.active');
                    if (activeTab) {
                        window.nav.setFocus(activeTab);
                        return true;
                    }
                }
            }
        }
        return false;
    });
};

MaggApp.prototype.switchView = function(viewName) {
    this.currentView = viewName;
    var views = document.querySelectorAll('.view');
    for (var i = 0; i < views.length; i++) {
        views[i].classList.remove('active');
    }

    var target = document.getElementById(viewName + '-view');
    if (target) target.classList.add('active');

    if (window.AndroidPlayer && window.AndroidPlayer.setPlayerActive) {
        try { window.AndroidPlayer.setPlayerActive(viewName === 'player'); } catch (e) {}
    }

    setTimeout(function() {
        if (viewName === 'login') {
            window.nav.setFocus(document.getElementById('input-server'));
        } else if (viewName === 'main') {
            var firstCat = document.querySelector('.category-item');
            if (firstCat && document.getElementById('category-sidebar').style.display !== 'none') {
                window.nav.setFocus(firstCat);
            } else {
                var firstTab = document.querySelector('.tab-btn.active') || document.querySelector('.tab-btn');
                if (firstTab) window.nav.setFocus(firstTab);
            }
        } else if (viewName === 'player') {
            window.nav.currentFocus = null;
        }
    }, 100);
};

MaggApp.prototype.handleLogin = function() {
    var self = this;
    this.isDemo = false;
    var server = document.getElementById('input-server').value.trim();
    var user = document.getElementById('input-username').value.trim();
    var pass = document.getElementById('input-password').value.trim();
    var statusEl = document.getElementById('login-status');

    if (!server || !user || !pass) {
        statusEl.textContent = 'Por favor completa todos los campos.';
        statusEl.className = 'status-msg error';
        return;
    }

    statusEl.textContent = 'Conectando con el servidor...';
    statusEl.className = 'status-msg loading';

    window.api.setCredentials(server, user, pass);
    window.api.authenticate().then(function(result) {
        if (result.success) {
            statusEl.textContent = '¡Conexión exitosa! Cargando contenido...';
            statusEl.className = 'status-msg success';
            self.updateUserBadge();
            setTimeout(function() {
                self.switchView('main');
                self.switchSection('live');
            }, 600);
        } else {
            statusEl.textContent = result.error || 'Error al autenticar';
            statusEl.className = 'status-msg error';
            self.switchView('login');
        }
    });
};

MaggApp.prototype.logout = function() {
    window.player.stop();
    window.api.clearCredentials();
    document.getElementById('login-status').textContent = '';
    this.switchView('login');
};

MaggApp.prototype.switchSection = function(section) {
    var self = this;
    this.currentSection = section;

    // Reset search
    this.searchQuery = '';
    var searchInput = document.getElementById('search-input');
    if (searchInput) searchInput.value = '';
    var btnClearSearch = document.getElementById('btn-clear-search');
    if (btnClearSearch) btnClearSearch.style.display = 'none';

    var tabBtns = document.querySelectorAll('.tab-btn');
    for (var i = 0; i < tabBtns.length; i++) {
        tabBtns[i].classList.toggle('active', tabBtns[i].dataset.section === section);
    }

    var sidebar = document.getElementById('category-sidebar');
    var browseEpg = document.getElementById('live-browse-epg');
    if (browseEpg) {
        browseEpg.style.display = (section === 'live') ? 'flex' : 'none';
    }

    if (section === 'continue') {
        if (sidebar) sidebar.style.display = 'none';
        this.loadContinueWatching();
        return;
    } else {
        if (sidebar) sidebar.style.display = 'flex';
    }

    var catContainer = document.getElementById('category-list');
    var gridContainer = document.getElementById('channel-grid');
    catContainer.innerHTML = this.renderCategorySkeleton();
    gridContainer.innerHTML = this.renderGridSkeleton(section === 'live');

    var loadPromise;
    if (section === 'live') {
        loadPromise = window.api.getLiveCategories();
    } else if (section === 'vod') {
        loadPromise = window.api.getVodCategories();
    } else if (section === 'series') {
        loadPromise = window.api.getSeriesCategories();
    }

    if (loadPromise) {
        loadPromise
            .then(function(categories) {
                self.categories = categories || [];
                self.renderCategories();
            })
            .catch(function(err) {
                console.error('Error loading categories:', err);
                catContainer.innerHTML = '<div class="error-state">Error: ' + err.message + '</div>';
            });
    }
};

/* ==========================================================
   CONTINUAR VIENDO (HISTORY)
   ========================================================== */
MaggApp.prototype.loadContinueWatching = function() {
    var history = [];
    try {
        history = JSON.parse(localStorage.getItem('magg_continue_watching') || '[]');
    } catch (e) {}

    this.rawStreams = history;
    this.applyFilterAndSort();

    var grid = document.getElementById('channel-grid');
    setTimeout(function() {
        var first = grid.querySelector('.channel-card');
        if (first) window.nav.setFocus(first);
    }, 150);
};

MaggApp.prototype.getSavedResumeTime = function(id) {
    try {
        var history = JSON.parse(localStorage.getItem('magg_continue_watching') || '[]');
        for (var i = 0; i < history.length; i++) {
            if (history[i].id == id) {
                return history[i].currentTime || 0;
            }
        }
    } catch (e) {}
    return 0;
};

MaggApp.prototype.renderCategories = function() {
    var self = this;
    var catContainer = document.getElementById('category-list');
    catContainer.innerHTML = '';

    if (!this.categories || this.categories.length === 0) {
        catContainer.innerHTML = '<div class="empty-state">No hay categorías disponibles</div>';
        return;
    }

    this.categories.forEach(function(cat, index) {
        var btn = document.createElement('button');
        btn.className = 'category-item focusable';
        btn.dataset.id = cat.category_id;
        btn.textContent = cat.category_name;
        if (index === 0) btn.classList.add('active');

        btn.addEventListener('click', function() {
            var all = document.querySelectorAll('.category-item');
            for (var j = 0; j < all.length; j++) all[j].classList.remove('active');
            btn.classList.add('active');
            self.loadCategoryContent(cat.category_id);
        });

        catContainer.appendChild(btn);
    });

    if (this.categories.length > 0) {
        this.loadCategoryContent(this.categories[0].category_id);
        setTimeout(function() {
            var first = catContainer.querySelector('.category-item');
            if (first) window.nav.setFocus(first);
        }, 100);
    }
};

MaggApp.prototype.loadCategoryContent = function(categoryId) {
    var self = this;
    this.selectedCategoryId = categoryId;
    var gridContainer = document.getElementById('channel-grid');

    if (this.isDemo) {
        this.applyFilterAndSort();
        return;
    }

    gridContainer.innerHTML = this.renderGridSkeleton(this.currentSection === 'live');

    var streamPromise;
    if (this.currentSection === 'live') {
        streamPromise = window.api.getLiveStreams(categoryId);
    } else if (this.currentSection === 'vod') {
        streamPromise = window.api.getVodStreams(categoryId);
    } else if (this.currentSection === 'series') {
        streamPromise = window.api.getSeries(categoryId);
    }

    if (streamPromise) {
        streamPromise
            .then(function(streams) {
                self.rawStreams = streams || [];
                self.applyFilterAndSort();
            })
            .catch(function(err) {
                console.error('Error loading streams:', err);
                gridContainer.innerHTML = '<div class="error-state">Error cargando contenido: ' + err.message + '</div>';
            });
    }
};

MaggApp.prototype.applyFilterAndSort = function() {
    var list = this.rawStreams.slice();

    // 1. Filter by Search Query
    if (this.searchQuery) {
        var query = this.searchQuery;
        list = list.filter(function(item) {
            var name = (item.name || item.title || '').toLowerCase();
            return name.indexOf(query) !== -1;
        });
    }

    // 2. Sort Logic
    if (this.sortBy === 'added' && this.currentSection !== 'continue') {
        list.sort(function(a, b) {
            var aAdded = parseInt(a.added || a.last_modified || a.releaseDate || 0, 10);
            var bAdded = parseInt(b.added || b.last_modified || b.releaseDate || 0, 10);
            return bAdded - aAdded;
        });
    } else if (this.sortBy === 'name') {
        list.sort(function(a, b) {
            var nameA = (a.name || a.title || '').toLowerCase();
            var nameB = (b.name || b.title || '').toLowerCase();
            return nameA.localeCompare(nameB);
        });
    }

    this.displayedStreams = list;
    this.renderStreams();
};

MaggApp.prototype.renderStreams = function() {
    var gridContainer = document.getElementById('channel-grid');
    gridContainer.innerHTML = '';
    gridContainer.scrollTop = 0;
    this.loadedCount = 0;

    // Apply Live mode (16:9) or VOD/Series poster mode
    if (this.currentSection === 'live') {
        gridContainer.className = 'channel-grid live-mode';
    } else {
        gridContainer.className = 'channel-grid';
    }

    var countEl = document.getElementById('items-count');
    if (countEl) {
        countEl.textContent = (this.displayedStreams ? this.displayedStreams.length : 0) + ' títulos';
    }

    if (!this.displayedStreams || this.displayedStreams.length === 0) {
        gridContainer.innerHTML = '<div class="empty-state">' + 
            (this.currentSection === 'continue' ? 'Aún no has empezado a ver ninguna película o serie' : 'No se encontraron resultados') + 
            '</div>';
        return;
    }

    this.loadMoreStreams();
};

MaggApp.prototype.loadMoreStreams = function() {
    var self = this;
    if (!this.displayedStreams || this.loadedCount >= this.displayedStreams.length) return;

    var gridContainer = document.getElementById('channel-grid');
    var batch = this.displayedStreams.slice(this.loadedCount, this.loadedCount + this.PAGE_SIZE);
    var startIndex = this.loadedCount;
    this.loadedCount += batch.length;

    var fragment = document.createDocumentFragment();

    batch.forEach(function(item, i) {
        var index = startIndex + i;
        var card = document.createElement('div');
        card.className = 'channel-card focusable';
        card.dataset.index = index;

        var iconUrl = item.stream_icon || item.cover || '';
        var title = item.name || item.title || 'Sin Título';
        var num = item.num ? '<span class="card-num">' + item.num + '</span>' : '';
        var ratingBadge = '';
        if (!item.num && item.rating && parseFloat(item.rating) > 0 && self.currentSection !== 'live') {
            ratingBadge = '<span class="card-badge-rating">⭐ ' + parseFloat(item.rating).toFixed(1) + '</span>';
        }

        // Added date badge
        var dateBadge = '';
        if (item.added) {
            var dateObj = new Date(parseInt(item.added, 10) * 1000);
            if (!isNaN(dateObj.getTime())) {
                var year = dateObj.getFullYear();
                if (year > 2000) dateBadge = '<span class="card-badge-date">' + year + '</span>';
            }
        }

        // Red progress bar for continue watching
        var progressBarHtml = '';
        var resumeTime = item.currentTime || self.getSavedResumeTime(item.stream_id || item.id);
        var duration = item.duration || 0;
        if (resumeTime > 0 && duration > 0) {
            var pct = Math.min((resumeTime / duration) * 100, 100);
            progressBarHtml = '<div class="card-progress-bar"><div class="card-progress-fill" style="width:' + pct + '%;"></div></div>';
        }

        card.innerHTML = 
            '<div class="card-poster">' +
                (iconUrl ? '<img src="' + iconUrl + '" loading="lazy" onerror="this.style.display=\'none\'" alt="" />' : '') +
                '<div class="card-placeholder">📺</div>' +
                num +
                ratingBadge +
                dateBadge +
                progressBarHtml +
            '</div>' +
            '<div class="card-title">' + title + '</div>';

        card.addEventListener('click', function() {
            if (self.currentSection === 'continue') {
                self.resumeContinueWatchingItem(item);
            } else if (self.currentSection === 'series') {
                self.openSeriesDetail(item);
            } else if (self.currentSection === 'vod') {
                self.openMovieDetail(item, index);
            } else {
                self.playStreamIndex(index);
            }
        });

        fragment.appendChild(card);
    });

    gridContainer.appendChild(fragment);
};

MaggApp.prototype.resumeContinueWatchingItem = function(entry) {
    window.player.currentSeries = null;
    window.player.episodesList = [];
    window.player.currentEpisodeIndex = -1;
    if (entry.streamData) {
        var stream = entry.streamData;
        var ext = stream.container_extension || 'mp4';
        var streamUrl = window.api.getStreamUrl(stream.id || stream.stream_id, entry.section, ext);
        this.switchView('player');
        window.player.play(stream, streamUrl, entry.currentTime);
    } else {
        // Fallback: direct movie / stream
        var streamUrl = window.api.getStreamUrl(entry.id, entry.section, 'mp4');
        this.switchView('player');
        window.player.play(entry, streamUrl, entry.currentTime);
    }
};

/* ==========================================================
   SERIES DETAILS & EPISODE SELECTION
   ========================================================== */
MaggApp.prototype.openSeriesDetail = function(seriesItem) {
    var self = this;
    var modal = document.getElementById('series-modal');
    modal.classList.add('active');

    // Set header info
    document.getElementById('series-title').textContent = seriesItem.name || 'Serie';
    document.getElementById('series-genre').textContent = seriesItem.genre || 'Serie TV';
    document.getElementById('series-rating').textContent = '⭐ ' + (seriesItem.rating || '8.0');
    document.getElementById('series-release').textContent = seriesItem.releaseDate || 'Reciente';
    document.getElementById('series-plot').textContent = seriesItem.plot || 'Cargando información y episodios...';

    var coverEl = document.getElementById('series-cover');
    if (seriesItem.cover) {
        coverEl.src = seriesItem.cover;
        coverEl.style.display = 'block';
    } else {
        coverEl.style.display = 'none';
    }

    var seasonTabs = document.getElementById('season-tabs');
    var episodesList = document.getElementById('episodes-list');
    seasonTabs.innerHTML = '<span style="color:#94a3b8">Cargando temporadas...</span>';
    episodesList.innerHTML = '<span style="color:#94a3b8">Cargando episodios...</span>';

    // Fetch full series info from Xtream API
    var seriesId = seriesItem.series_id;
    window.api.getSeriesInfo(seriesId)
        .then(function(data) {
            self.currentSeriesData = data;
            if (data.info && data.info.plot) {
                document.getElementById('series-plot').textContent = data.info.plot;
            }
            self.renderSeasonsAndEpisodes(data);
        })
        .catch(function(err) {
            console.error('Error loading series info:', err);
            episodesList.innerHTML = '<div class="error-state">Error cargando episodios: ' + err.message + '</div>';
        });

    setTimeout(function() {
        var btnClose = document.getElementById('btn-close-series');
        if (btnClose) window.nav.setFocus(btnClose);
    }, 100);
};

MaggApp.prototype.renderSeasonsAndEpisodes = function(seriesData) {
    var self = this;
    var seasonTabs = document.getElementById('season-tabs');
    seasonTabs.innerHTML = '';

    var episodesObj = seriesData.episodes || {};
    var seasonKeys = Object.keys(episodesObj);

    if (seasonKeys.length === 0) {
        seasonTabs.innerHTML = '<span style="color:#94a3b8">No se encontraron temporadas</span>';
        document.getElementById('episodes-list').innerHTML = '<div class="empty-state">No hay episodios disponibles</div>';
        return;
    }

    seasonKeys.forEach(function(sKey, idx) {
        var btn = document.createElement('button');
        btn.className = 'season-btn focusable';
        btn.textContent = 'Temporada ' + sKey;
        if (idx === 0) btn.classList.add('active');

        btn.addEventListener('click', function() {
            var all = document.querySelectorAll('.season-btn');
            for (var m = 0; m < all.length; m++) all[m].classList.remove('active');
            btn.classList.add('active');
            self.renderEpisodes(episodesObj[sKey]);
        });

        seasonTabs.appendChild(btn);
    });

    // Render first season by default
    this.renderEpisodes(episodesObj[seasonKeys[0]]);
};

MaggApp.prototype.renderEpisodes = function(episodesArray) {
    var self = this;
    this.currentEpisodesList = episodesArray || [];
    var episodesList = document.getElementById('episodes-list');
    episodesList.innerHTML = '';

    if (!episodesArray || episodesArray.length === 0) {
        episodesList.innerHTML = '<div class="empty-state">No hay episodios en esta temporada</div>';
        return;
    }

    episodesArray.forEach(function(ep, epIndex) {
        var item = document.createElement('div');
        item.className = 'episode-item focusable';

        var epNum = ep.episode_num ? 'Cap. ' + ep.episode_num + ': ' : '';
        var epTitle = ep.title || ('Episodio ' + (ep.episode_num || ''));

        // Progress indicator if partially watched
        var resumeTime = self.getSavedResumeTime(ep.id);
        var progressTag = resumeTime > 10 ? ' <span style="color:var(--accent); font-size:12px;">(Continuar)</span>' : '';

        item.innerHTML = 
            '<div class="episode-name">' + epNum + epTitle + progressTag + '</div>' +
            '<div class="episode-play-icon">▶ Reproducir</div>';

        item.addEventListener('click', function() {
            self.playEpisode(ep, episodesArray, epIndex);
        });

        episodesList.appendChild(item);
    });

    setTimeout(function() {
        var firstEp = episodesList.querySelector('.episode-item');
        if (firstEp) window.nav.setFocus(firstEp);
    }, 150);
};

MaggApp.prototype.playEpisode = function(ep, episodesArray, epIndex) {
    var self = this;
    this.closeSeriesDetail();

    var ext = ep.container_extension || 'mp4';
    var streamUrl = window.api.getStreamUrl(ep.id, 'series', ext);

    var epStream = {
        name: ep.title ? ('Capítulo ' + ep.episode_num + ' - ' + ep.title) : ('Episodio ' + ep.episode_num),
        stream_icon: ep.info && ep.info.movie_image ? ep.info.movie_image : '',
        num: ep.episode_num,
        season_num: ep.season_num || 1,
        id: ep.id,
        stream_id: ep.id,
        container_extension: ext
    };

    var nextCb = null;
    var prevCb = null;

    if (episodesArray && epIndex !== undefined) {
        if (epIndex + 1 < episodesArray.length) {
            nextCb = function() {
                self.playEpisode(episodesArray[epIndex + 1], episodesArray, epIndex + 1);
            };
        }
        if (epIndex - 1 >= 0) {
            prevCb = function() {
                self.playEpisode(episodesArray[epIndex - 1], episodesArray, epIndex - 1);
            };
        }
    }

    var resumeTime = this.getSavedResumeTime(ep.id);

    window.player.currentSeries = self.currentSeriesData;
    window.player.episodesList = episodesArray || [];
    window.player.currentEpisodeIndex = epIndex;

    this.switchView('player');
    window.player.play(epStream, streamUrl, resumeTime, nextCb, prevCb);
};

MaggApp.prototype.closeSeriesDetail = function() {
    var modal = document.getElementById('series-modal');
    if (modal) modal.classList.remove('active');
};

/* ==========================================================
   VIDEO PLAYBACK & ZAPPING
   ========================================================== */
MaggApp.prototype.playStreamIndex = function(index) {
    if (index < 0 || index >= this.displayedStreams.length) return;

    if (this.currentView === 'player' && this.currentSection === 'live' && this.currentStreamIndex >= 0 && this.currentStreamIndex !== index) {
        this.previousStreamIndex = this.currentStreamIndex;
    }

    this.currentStreamIndex = index;
    var stream = this.displayedStreams[index];

    window.player.currentSeries = null;
    window.player.episodesList = [];
    window.player.currentEpisodeIndex = -1;

    var streamId = stream.stream_id || stream.id;
    var ext = stream.container_extension || (this.currentSection === 'live' ? 'm3u8' : 'mp4');
    var streamUrl = window.api.getStreamUrl(streamId, this.currentSection, ext);

    var resumeTime = (this.currentSection !== 'live') ? this.getSavedResumeTime(streamId) : 0;

    this.switchView('player');
    window.player.play(stream, streamUrl, resumeTime);
};

MaggApp.prototype.tunePreviousChannel = function() {
    if (this.previousStreamIndex !== null && this.previousStreamIndex !== undefined && this.previousStreamIndex >= 0 && this.previousStreamIndex < this.displayedStreams.length) {
        var prev = this.previousStreamIndex;
        this.playStreamIndex(prev);
        if (window.player && window.player.showToast) {
            window.player.showToast('↩ Canal anterior • Presione Atrás de nuevo para salir', 2500);
        }
        return true;
    }
    return false;
};

MaggApp.prototype.tuneByNumber = function(numStr) {
    var targetNum = parseInt(numStr, 10);
    if (isNaN(targetNum)) return;

    var streams = this.rawStreams || this.displayedStreams || [];
    var foundIdx = -1;

    // 1. Exact match on stream.num
    for (var i = 0; i < streams.length; i++) {
        if (parseInt(streams[i].num, 10) === targetNum) {
            foundIdx = i;
            break;
        }
    }

    // 2. Exact match on stream_id
    if (foundIdx === -1) {
        for (var i = 0; i < streams.length; i++) {
            if (parseInt(streams[i].stream_id || streams[i].id, 10) === targetNum) {
                foundIdx = i;
                break;
            }
        }
    }

    // 3. Name starts with number (e.g. "105 - Las Estrellas" or "105 Las")
    if (foundIdx === -1) {
        var prefix = String(targetNum);
        for (var i = 0; i < streams.length; i++) {
            var name = (streams[i].name || '').trim();
            if (name.indexOf(prefix) === 0) {
                foundIdx = i;
                break;
            }
        }
    }

    // 4. Position index (1-based, e.g. typing 1 goes to first channel)
    if (foundIdx === -1 && targetNum > 0 && targetNum <= streams.length) {
        foundIdx = targetNum - 1;
    }

    if (foundIdx !== -1) {
        this.displayedStreams = streams;
        this.playStreamIndex(foundIdx);
        if (window.player && window.player.showLiveBanner) {
            window.player.showLiveBanner(4000);
        }
    } else {
        if (window.player && window.player.showToast) {
            window.player.showToast('Canal #' + numStr + ' no encontrado', 2500);
        }
    }
};

MaggApp.prototype.zap = function(delta) {
    if (this.currentView !== 'player' || this.displayedStreams.length === 0) return;
    var nextIndex = this.currentStreamIndex + delta;
    if (nextIndex >= this.displayedStreams.length) nextIndex = 0;
    if (nextIndex < 0) nextIndex = this.displayedStreams.length - 1;
    this.playStreamIndex(nextIndex);
};

MaggApp.prototype.tuneChannel = function(ch) {
    var streams = this.rawStreams || this.displayedStreams || [];
    var idx = -1;
    for (var i = 0; i < streams.length; i++) {
        if ((streams[i].stream_id && streams[i].stream_id === ch.stream_id) || (streams[i].id && streams[i].id === ch.id)) {
            idx = i;
            break;
        }
    }
    if (idx !== -1) {
        this.displayedStreams = streams;
        this.playStreamIndex(idx);
    } else {
        var streamId = ch.stream_id || ch.id;
        var ext = ch.container_extension || 'm3u8';
        var streamUrl = window.api.getStreamUrl(streamId, 'live', ext);
        window.player.play(ch, streamUrl, 0);
    }
};

MaggApp.prototype.closePlayer = function() {
    var self = this;
    window.player.stop();

    if (this.currentEpisodesList && this.currentEpisodesList.length > 0 && this.currentSeriesData) {
        // Return directly to the episodes modal
        this.switchView('main');
        var modal = document.getElementById('series-modal');
        if (modal) modal.classList.add('active');
        setTimeout(function() {
            var activeEp = document.querySelector('#episodes-list .episode-item');
            if (activeEp) window.nav.setFocus(activeEp);
        }, 150);
    } else {
        // Return to the channel grid
        this.switchView('main');
        setTimeout(function() {
            var card = document.querySelector('.channel-card[data-index="' + self.currentStreamIndex + '"]');
            if (card) window.nav.setFocus(card);
        }, 150);
    }
};

MaggApp.prototype.loadDemoContent = function() {
    var self = this;
    this.isDemo = true;
    document.getElementById('input-server').value = 'http://demo-server.iptv:8080';
    document.getElementById('input-username').value = 'demo_user';
    document.getElementById('input-password').value = 'demo_pass';

    this.categories = [
        { category_id: '1', category_name: 'Noticias & Entretenimiento' },
        { category_id: '2', category_name: 'Deportes En Vivo' },
        { category_id: '3', category_name: 'Cine & Series HD' }
    ];

    this.switchView('main');
    this.currentSection = 'live';

    this.rawStreams = [
        {
            num: 1,
            name: 'Big Buck Bunny 4K/HD (Test Stream)',
            stream_id: 'sample1',
            stream_icon: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c5/Big_buck_bunny_poster_big.jpg/320px-Big_buck_bunny_poster_big.jpg',
            container_extension: 'm3u8',
            added: '1730000000'
        },
        {
            num: 2,
            name: 'Tears of Steel (Sci-Fi Test)',
            stream_id: 'sample2',
            stream_icon: 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/e0/Tears_of_Steel_poster.jpg/320px-Tears_of_Steel_poster.jpg',
            container_extension: 'm3u8',
            added: '1731000000'
        },
        {
            num: 3,
            name: 'Sintel Animation HD',
            stream_id: 'sample3',
            stream_icon: 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/dc/Sintel_poster.jpg/320px-Sintel_poster.jpg',
            container_extension: 'm3u8',
            added: '1729000000'
        }
    ];

    window.api.getStreamUrl = function(id) {
        if (id === 'sample1') return 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
        if (id === 'sample2') return 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8';
        return 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8';
    };

    this.renderCategories();
    this.applyFilterAndSort();
};

/* ==========================================================
   HEADER CLOCK, USER BADGE & SKELETON LOADERS
   ========================================================== */
MaggApp.prototype.startHeaderClock = function() {
    var update = function() {
        var el = document.getElementById('header-clock');
        if (!el) return;
        var now = new Date();
        var hh = String(now.getHours());
        var mm = String(now.getMinutes());
        if (hh.length < 2) hh = '0' + hh;
        if (mm.length < 2) mm = '0' + mm;
        el.textContent = hh + ':' + mm;
    };
    update();
    setInterval(update, 10000);
};

MaggApp.prototype.updateUserBadge = function() {
    var badge = document.getElementById('header-user-badge');
    var textEl = document.getElementById('header-user-text');
    if (!badge || !textEl || !window.api) return;
    if (window.api.username) {
        var exp = window.api.formatExpiry ? window.api.formatExpiry() : '';
        textEl.textContent = '👤 ' + window.api.username + (exp ? (' • Vence: ' + exp) : '');
        badge.style.display = 'flex';
    }
};

MaggApp.prototype.renderCategorySkeleton = function() {
    var html = '';
    for (var i = 0; i < 8; i++) {
        html += '<div class="skeleton-cat"><div class="skeleton-line" style="width:72%;"></div></div>';
    }
    return html;
};

MaggApp.prototype.renderGridSkeleton = function(isLive) {
    var html = '';
    var count = isLive ? 12 : 10;
    for (var i = 0; i < count; i++) {
        html += '<div class="skeleton-card' + (isLive ? ' live' : '') + '">' +
            '<div class="skeleton-poster"></div>' +
            '<div class="skeleton-title"><div class="skeleton-line" style="width:80%;"></div></div>' +
        '</div>';
    }
    return html;
};

/* ==========================================================
   LIVE TV BROWSE EPG PREVIEW BAR
   ========================================================== */
MaggApp.prototype.updateLiveBrowseEpg = function(stream) {
    var self = this;
    var chEl = document.getElementById('browse-epg-channel');
    var nowEl = document.getElementById('browse-epg-now');
    var nextEl = document.getElementById('browse-epg-next');
    var fillEl = document.getElementById('browse-epg-fill');
    if (!chEl || !nowEl || !stream) return;

    var streamId = stream.stream_id || stream.id;
    chEl.textContent = (stream.num ? ('#' + stream.num + ' ') : '') + (stream.name || 'Canal');
    nowEl.textContent = 'Cargando programación...';
    if (nextEl) nextEl.textContent = '';
    if (fillEl) fillEl.style.width = '0%';

    if (this.isDemo || !streamId || !window.api || !window.api.getShortEpg) {
        nowEl.textContent = 'Transmisión en vivo';
        return;
    }

    clearTimeout(this.browseEpgTimer);
    this.browseEpgTargetId = streamId;
    this.browseEpgTimer = setTimeout(function() {
        window.api.getShortEpg(streamId, 2).then(function(list) {
            if (String(self.browseEpgTargetId) !== String(streamId)) return;
            if (list && list.length > 0) {
                var cur = list[0];
                var range = (cur.startStr && cur.endStr) ? (' (' + cur.startStr + ' - ' + cur.endStr + ')') : '';
                nowEl.textContent = (cur.title || 'En vivo') + range;
                if (fillEl) fillEl.style.width = (cur.progress || 0) + '%';
                if (list.length > 1 && nextEl) {
                    nextEl.textContent = ' • Siguiente: ' + (list[1].title || '') + (list[1].startStr ? (' (' + list[1].startStr + ')') : '');
                }
            } else {
                nowEl.textContent = 'Transmisión en vivo (sin guía)';
                if (fillEl) fillEl.style.width = '0%';
            }
        }).catch(function() {
            if (String(self.browseEpgTargetId) === String(streamId)) {
                nowEl.textContent = 'Transmisión en vivo';
            }
        });
    }, 350);
};

/* ==========================================================
   MOVIE (VOD) DETAIL MODAL
   ========================================================== */
MaggApp.prototype.openMovieDetail = function(vodItem, index) {
    var self = this;
    var modal = document.getElementById('vod-modal');
    if (!modal) {
        this.playStreamIndex(index);
        return;
    }

    this.pendingVodItem = vodItem;
    this.pendingVodIndex = index;

    var streamId = vodItem.stream_id || vodItem.id;
    var posterImg = document.getElementById('vod-detail-poster');
    var posterFallback = document.getElementById('vod-detail-poster-fallback');
    var titleEl = document.getElementById('vod-detail-title');
    var ratingEl = document.getElementById('vod-detail-rating');
    var yearEl = document.getElementById('vod-detail-year');
    var durEl = document.getElementById('vod-detail-duration');
    var genreEl = document.getElementById('vod-detail-genre');
    var plotEl = document.getElementById('vod-detail-plot');
    var creditsEl = document.getElementById('vod-detail-credits');
    var playBtn = document.getElementById('btn-vod-play');

    if (titleEl) titleEl.textContent = vodItem.name || vodItem.title || 'Película';
    if (ratingEl) ratingEl.textContent = '⭐ ' + (vodItem.rating ? parseFloat(vodItem.rating).toFixed(1) : '--');
    if (yearEl) yearEl.textContent = vodItem.year || 'VOD';
    if (durEl) durEl.textContent = 'HD';
    if (genreEl) genreEl.textContent = 'Cine';
    if (plotEl) plotEl.textContent = 'Cargando sinopsis y detalles...';
    if (creditsEl) creditsEl.innerHTML = '';

    var iconUrl = vodItem.stream_icon || vodItem.cover || '';
    if (posterImg && posterFallback) {
        if (iconUrl) {
            posterImg.src = iconUrl;
            posterImg.style.display = 'block';
            posterFallback.style.display = 'none';
            posterImg.onerror = function() {
                posterImg.style.display = 'none';
                posterFallback.style.display = 'flex';
            };
        } else {
            posterImg.style.display = 'none';
            posterFallback.style.display = 'flex';
        }
    }

    var resumeTime = this.getSavedResumeTime(streamId);
    if (playBtn) {
        if (resumeTime > 10 && window.player && window.player.formatTime) {
            playBtn.textContent = '▶ Continuar desde ' + window.player.formatTime(resumeTime);
        } else {
            playBtn.textContent = '▶ Reproducir Película';
        }
    }

    modal.classList.add('active');
    setTimeout(function() {
        if (playBtn) window.nav.setFocus(playBtn);
    }, 100);

    if (!this.isDemo && streamId && window.api && window.api.getVodInfo) {
        window.api.getVodInfo(streamId).then(function(data) {
            if (!self.pendingVodItem || (self.pendingVodItem.stream_id || self.pendingVodItem.id) !== streamId) return;
            var info = (data && data.info) ? data.info : {};
            if (titleEl && info.name) titleEl.textContent = info.name;
            if (ratingEl && info.rating) ratingEl.textContent = '⭐ ' + info.rating;
            if (yearEl && info.releasedate) yearEl.textContent = String(info.releasedate).split('-')[0];
            if (durEl && info.duration) durEl.textContent = info.duration;
            if (genreEl && info.genre) genreEl.textContent = info.genre;
            if (plotEl) plotEl.textContent = info.plot || 'Sin sinopsis disponible.';

            var creditsHtml = '';
            if (info.director) creditsHtml += '<div><strong>Director:</strong> ' + info.director + '</div>';
            if (info.cast) creditsHtml += '<div><strong>Reparto:</strong> ' + info.cast + '</div>';
            if (creditsEl) creditsEl.innerHTML = creditsHtml;

            if (posterImg && info.movie_image && !iconUrl) {
                posterImg.src = info.movie_image;
                posterImg.style.display = 'block';
                if (posterFallback) posterFallback.style.display = 'none';
            }
        }).catch(function() {
            if (plotEl) plotEl.textContent = 'Listo para reproducir.';
        });
    } else {
        if (plotEl) plotEl.textContent = 'Listo para reproducir.';
    }
};

MaggApp.prototype.closeMovieDetail = function() {
    var modal = document.getElementById('vod-modal');
    if (modal) modal.classList.remove('active');
    if (this.pendingVodIndex !== undefined && this.pendingVodIndex >= 0) {
        var idx = this.pendingVodIndex;
        setTimeout(function() {
            var card = document.querySelector('.channel-card[data-index="' + idx + '"]');
            if (card) window.nav.setFocus(card);
        }, 100);
    }
};

MaggApp.prototype.playCurrentMovie = function() {
    var item = this.pendingVodItem;
    var idx = this.pendingVodIndex;
    var modal = document.getElementById('vod-modal');
    if (modal) modal.classList.remove('active');

    if (idx !== undefined && idx >= 0 && this.displayedStreams && this.displayedStreams[idx] === item) {
        this.playStreamIndex(idx);
    } else if (item) {
        var streamId = item.stream_id || item.id;
        var ext = item.container_extension || 'mp4';
        var url = window.api.getStreamUrl(streamId, 'vod', ext);
        var resume = this.getSavedResumeTime(streamId);
        this.currentSection = 'vod';
        this.switchView('player');
        window.player.play(item, url, resume);
    }
};

/* ==========================================================
   GLOBAL TV SEARCH MODAL (WITH ON-SCREEN KEYBOARD)
   ========================================================== */
MaggApp.prototype.openGlobalSearch = function() {
    var modal = document.getElementById('search-modal');
    if (!modal) return;

    this.gSearchQuery = this.gSearchQuery || '';
    this.gSearchFilter = this.gSearchFilter || 'all';
    this.buildGlobalSearchKeyboard();
    this.updateGlobalSearchDisplay();

    modal.classList.add('active');
    setTimeout(function() {
        var firstKey = document.querySelector('#gsearch-keyboard .kb-key[data-key="Q"]') ||
                       document.querySelector('#gsearch-keyboard .kb-key');
        if (firstKey) window.nav.setFocus(firstKey);
    }, 100);
};

MaggApp.prototype.closeGlobalSearch = function() {
    var modal = document.getElementById('search-modal');
    if (modal) modal.classList.remove('active');
    setTimeout(function() {
        var target = document.getElementById('btn-open-global-search') || document.querySelector('.tab-btn.active');
        if (target) window.nav.setFocus(target);
    }, 100);
};

MaggApp.prototype.buildGlobalSearchKeyboard = function() {
    var self = this;
    var kb = document.getElementById('gsearch-keyboard');
    if (!kb) return;

    var rows = [
        ['1','2','3','4','5','6','7','8','9','0'],
        ['Q','W','E','R','T','Y','U','I','O','P'],
        ['A','S','D','F','G','H','J','K','L','Ñ'],
        ['Z','X','C','V','B','N','M','⌫'],
        ['ESPACIO','BORRAR']
    ];

    kb.innerHTML = '';
    for (var r = 0; r < rows.length; r++) {
        var rowDiv = document.createElement('div');
        rowDiv.className = 'kb-row';
        for (var c = 0; c < rows[r].length; c++) {
            (function(keyVal) {
                var btn = document.createElement('button');
                var extra = '';
                if (keyVal === 'ESPACIO') extra = ' kb-space';
                else if (keyVal === 'BORRAR') extra = ' kb-clear';
                else if (keyVal === '⌫') extra = ' kb-del';
                btn.className = 'kb-key focusable' + extra;
                btn.dataset.key = keyVal;
                btn.textContent = keyVal;
                btn.addEventListener('click', function() {
                    self.pressGlobalSearchKey(keyVal);
                });
                rowDiv.appendChild(btn);
            })(rows[r][c]);
        }
        kb.appendChild(rowDiv);
    }
};

MaggApp.prototype.pressGlobalSearchKey = function(k) {
    if (k === '⌫') {
        this.gSearchQuery = (this.gSearchQuery || '').slice(0, -1);
    } else if (k === 'BORRAR') {
        this.gSearchQuery = '';
    } else if (k === 'ESPACIO') {
        this.gSearchQuery = (this.gSearchQuery || '') + ' ';
    } else {
        this.gSearchQuery = (this.gSearchQuery || '') + k;
    }
    this.updateGlobalSearchDisplay();
    this.triggerGlobalSearch();
};

MaggApp.prototype.backspaceGlobalSearch = function() {
    this.gSearchQuery = (this.gSearchQuery || '').slice(0, -1);
    this.updateGlobalSearchDisplay();
    this.triggerGlobalSearch();
};

MaggApp.prototype.setGlobalSearchFilter = function(f) {
    this.gSearchFilter = f || 'all';
    var btns = document.querySelectorAll('#gsearch-filters .gsearch-filter');
    for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].dataset.filter === this.gSearchFilter);
    }
    this.triggerGlobalSearch();
};

MaggApp.prototype.updateGlobalSearchDisplay = function() {
    var el = document.getElementById('gsearch-query-text');
    if (!el) return;
    if (this.gSearchQuery && this.gSearchQuery.length > 0) {
        el.textContent = this.gSearchQuery;
        el.classList.remove('placeholder');
    } else {
        el.textContent = 'Usa el teclado del control...';
        el.classList.add('placeholder');
    }
};

MaggApp.prototype.triggerGlobalSearch = function() {
    var self = this;
    var q = (this.gSearchQuery || '').trim();
    var statusEl = document.getElementById('gsearch-status');
    var gridEl = document.getElementById('gsearch-results-grid');

    clearTimeout(this.gSearchTimer);
    if (q.length < 2) {
        if (statusEl) statusEl.textContent = 'Escribe al menos 2 letras para buscar en todo el catálogo';
        if (gridEl) gridEl.innerHTML = '';
        return;
    }

    if (statusEl) statusEl.textContent = 'Buscando "' + q + '" en todo el catálogo...';
    this.gSearchTimer = setTimeout(function() {
        if (self.isDemo) {
            var qLower = q.toLowerCase();
            var demoHits = (self.rawStreams || []).filter(function(item) {
                return (item.name || '').toLowerCase().indexOf(qLower) !== -1;
            });
            self.renderGlobalSearchResults({ live: demoHits, vod: [], series: [] }, q);
            return;
        }
        window.api.searchAll(q, self.gSearchFilter).then(function(found) {
            self.renderGlobalSearchResults(found, q);
        }).catch(function(err) {
            if (statusEl) statusEl.textContent = 'Error en búsqueda: ' + err.message;
        });
    }, 450);
};

MaggApp.prototype.renderGlobalSearchResults = function(found, q) {
    var self = this;
    var statusEl = document.getElementById('gsearch-status');
    var gridEl = document.getElementById('gsearch-results-grid');
    if (!gridEl) return;

    var combined = [];
    var i;
    for (i = 0; i < (found.live ? found.live.length : 0); i++) {
        combined.push({ type: 'live', label: 'EN VIVO', item: found.live[i] });
    }
    for (i = 0; i < (found.vod ? found.vod.length : 0); i++) {
        combined.push({ type: 'vod', label: 'PELÍCULA', item: found.vod[i] });
    }
    for (i = 0; i < (found.series ? found.series.length : 0); i++) {
        combined.push({ type: 'series', label: 'SERIE', item: found.series[i] });
    }

    if (statusEl) {
        statusEl.textContent = combined.length + ' resultado(s) para "' + q + '"';
    }

    gridEl.innerHTML = '';
    if (combined.length === 0) {
        gridEl.innerHTML = '<div class="empty-state" style="grid-column:1/-1;">No se encontraron resultados</div>';
        return;
    }

    var fragment = document.createDocumentFragment();
    combined.forEach(function(entry) {
        var item = entry.item;
        var card = document.createElement('div');
        card.className = 'gsearch-card focusable';
        var iconUrl = item.stream_icon || item.cover || '';
        var title = item.name || item.title || 'Sin Título';

        card.innerHTML =
            '<div class="gsearch-poster">' +
                (iconUrl ? '<img src="' + iconUrl + '" loading="lazy" onerror="this.style.display=\'none\'" alt="" />' : '') +
                '<div class="card-placeholder">📺</div>' +
                '<span class="gsearch-badge ' + entry.type + '">' + entry.label + '</span>' +
            '</div>' +
            '<div class="gsearch-card-title">' + title + '</div>';

        card.addEventListener('click', function() {
            var modal = document.getElementById('search-modal');
            if (modal) modal.classList.remove('active');

            if (entry.type === 'series') {
                self.currentSection = 'series';
                self.openSeriesDetail(item);
            } else if (entry.type === 'vod') {
                self.currentSection = 'vod';
                self.pendingVodIndex = -1;
                self.openMovieDetail(item, -1);
            } else {
                self.currentSection = 'live';
                var streamId = item.stream_id || item.id;
                var ext = item.container_extension || 'm3u8';
                var streamUrl = window.api.getStreamUrl(streamId, 'live', ext);
                self.switchView('player');
                window.player.play(item, streamUrl, 0);
            }
        });

        fragment.appendChild(card);
    });
    gridEl.appendChild(fragment);
};

window.addEventListener('DOMContentLoaded', function() {
    window.app = new MaggApp();
});
