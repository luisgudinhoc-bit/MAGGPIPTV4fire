/**
 * Unified Video Player Engine
 * Dual-Mode TV Experience:
 * 1. NETFLIX / PRIME VIDEO Style for VOD (Películas & Series):
 *    - Instant OK to Pause / Play with center pulse indicator
 *    - Instant Left / Right Arrow keys to Scrub / Seek (-10s / +10s)
 *    - Up Arrow to view bottom controls (Episodios, Audio y Subtítulos)
 *    - Down Arrow to instantly dismiss HUD and resume clean watching
 * 2. TOTALPLAY Style for Live TV (Canales en Vivo):
 *    - Up / Down Arrow directly zaps channels
 *    - Left Arrow opens Totalplay Split-Screen Quick Guide (Categorías Grandes + Canales)
 *    - Channel Info Banner at bottom with logo, number, name, category, clock
 *    - OK opens Quick Guide or tunes focused channel
 */
'use strict';

function VideoPlayer() {
    this.videoElement = null;
    this.hls = null;
    this.isTizen = typeof window.tizen !== 'undefined' && typeof window.webapis !== 'undefined' && window.webapis.avplay;
    this.isAndroid = typeof window.AndroidPlayer !== 'undefined' && window.AndroidPlayer.isAvailable && window.AndroidPlayer.isAvailable();
    this.currentUrl = null;
    this.currentStream = null;
    this.isPlaying = false;
    this.isLive = false;
    this.osdTimeout = null;
    this.liveBannerTimeout = null;
    this.actionPulseTimeout = null;
    this.duration = 0;
    this.currentTime = 0;
    this.progressInterval = null;
    this.onNextEpisode = null;
    this.onPrevEpisode = null;
    this.episodesList = [];
    this.currentEpisodeIndex = -1;
    this.currentSeries = null;
    this.liveSelectedCategory = 'all';

    this.init();
}

VideoPlayer.prototype.init = function() {
    var self = this;
    this.videoElement = document.getElementById('main-video');
    this.spinnerElement = document.getElementById('player-spinner');
    this.errorElement = document.getElementById('player-error');

    if (this.videoElement) {
        this.videoElement.addEventListener('waiting', function() {
            self.showSpinner(true);
            if (self.isLive && self.isPlaying) {
                self.armLiveStallWatchdog();
            }
        });
        this.videoElement.addEventListener('stalled', function() {
            if (self.isLive && self.isPlaying) {
                self.armLiveStallWatchdog();
            }
        });
        this.videoElement.addEventListener('playing', function() {
            self.showSpinner(false);
            self.clearLiveStallWatchdog();
            self.isPlaying = true;
            self.updatePlayPauseIcon();
            self.checkPcVideoCodec();
            if (self.isLive) {
                clearTimeout(self.liveHealthyTimer);
                self.liveHealthyTimer = setTimeout(function() {
                    self._liveReconnects = 0;
                }, 15000);
            }
        });
        this.videoElement.addEventListener('loadeddata', function() {
            self.showSpinner(false);
            self.clearLiveStallWatchdog();
            self.checkPcVideoCodec();
        });
        this.videoElement.addEventListener('seeked', function() {
            self.showSpinner(false);
        });
        this.videoElement.addEventListener('ended', function() {
            if (self.isLive) {
                self.reconnectLiveStream();
            }
        });
        this.videoElement.addEventListener('pause', function() {
            self.clearLiveStallWatchdog();
            self.isPlaying = false;
            self.updatePlayPauseIcon();
            if (!self.isLive) self.showOSD(true);
        });
        this.videoElement.addEventListener('timeupdate', function() {
            if (self.isLive && self.videoElement && !self.videoElement.paused) {
                if (self._lastLiveVideoTime !== self.videoElement.currentTime) {
                    self._lastLiveVideoTime = self.videoElement.currentTime;
                    self.clearLiveStallWatchdog();
                }
            }
            self.onTimeUpdate();
        });
        this.videoElement.addEventListener('durationchange', function() {
            if (self.videoElement && isFinite(self.videoElement.duration) && self.videoElement.duration > 0) {
                self.duration = self.videoElement.duration;
                self.updateTimeDisplay();
            }
        });
        this.videoElement.addEventListener('loadedmetadata', function() {
            if (self.videoElement && isFinite(self.videoElement.duration) && self.videoElement.duration > 0) {
                self.duration = self.videoElement.duration;
            }
            self.updateTimeDisplay();
        });
        this.videoElement.addEventListener('canplay', function() {
            self.showSpinner(false);
        });
        this.videoElement.addEventListener('error', function(e) {
            if (!self.videoElement || !self.videoElement.getAttribute('src')) return;
            var curSrc = self.videoElement.getAttribute('src') || '';
            var canProxy = !self.isTizen && !self._proxyRetried && curSrc.indexOf('/proxy?url=') === -1 && window.location.protocol.indexOf('http') === 0;
            if (canProxy && curSrc.indexOf('http') === 0) {
                self._proxyRetried = true;
                console.warn('[HTML5] Direct stream failed, retrying via local PC proxy:', curSrc);
                self.playHtml5('/proxy?url=' + encodeURIComponent(curSrc), self.currentTime || 0);
                return;
            }
            console.error('Video error:', e);
            self.handleError('Error en reproducción');
        });
    }

    this.bindControls();
};

VideoPlayer.prototype.bindControls = function() {
    var self = this;

    // VOD Play/Pause
    var btnPlayPause = document.getElementById('btn-play-pause');
    if (btnPlayPause) {
        btnPlayPause.addEventListener('click', function(e) {
            e.stopPropagation();
            self.togglePlayPause();
        });
    }

    // VOD Rewind -10s
    var btnRewind = document.getElementById('btn-rewind');
    if (btnRewind) {
        btnRewind.addEventListener('click', function(e) {
            e.stopPropagation();
            self.seekRelative(-10);
        });
    }

    // VOD Forward +10s
    var btnForward = document.getElementById('btn-forward');
    if (btnForward) {
        btnForward.addEventListener('click', function(e) {
            e.stopPropagation();
            self.seekRelative(10);
        });
    }

    // VOD Next Episode
    var btnNextEp = document.getElementById('btn-next-ep');
    if (btnNextEp) {
        btnNextEp.addEventListener('click', function(e) {
            e.stopPropagation();
            if (self.onNextEpisode) self.onNextEpisode();
        });
    }

    // VOD Top-Left Back Button
    var btnBack = document.getElementById('vod-btn-back');
    if (btnBack) {
        btnBack.addEventListener('click', function(e) {
            e.stopPropagation();
            if (window.app && window.app.closePlayer) {
                window.app.closePlayer();
            }
        });
    }

    // VOD Top Audio & Subtitles Button
    var btnTopAudio = document.getElementById('vod-btn-top-audio');
    if (btnTopAudio) {
        btnTopAudio.addEventListener('click', function(e) {
            e.stopPropagation();
            self.openTrackSelector('audio');
        });
    }

    // VOD Top Episodes Button
    var btnTopEp = document.getElementById('vod-btn-top-episodes');
    if (btnTopEp) {
        btnTopEp.addEventListener('click', function(e) {
            e.stopPropagation();
            self.toggleEpisodesDrawer();
        });
    }

    // VOD Episodes Drawer Button
    var btnEpisodes = document.getElementById('btn-player-episodes');
    if (btnEpisodes) {
        btnEpisodes.addEventListener('click', function(e) {
            e.stopPropagation();
            self.toggleEpisodesDrawer();
        });
    }

    // Close Episodes Drawer Button
    var btnCloseDrawer = document.getElementById('btn-close-drawer');
    if (btnCloseDrawer) {
        btnCloseDrawer.addEventListener('click', function(e) {
            e.stopPropagation();
            self.closeEpisodesDrawer();
        });
    }

    // Audio & Subtitles
    var btnAudio = document.getElementById('btn-audio');
    if (btnAudio) {
        btnAudio.addEventListener('click', function(e) {
            e.stopPropagation();
            self.openTrackSelector('audio');
        });
    }

    // Live TV Top-Left Back Button (PC mouse support)
    var btnLiveBack = document.getElementById('live-btn-back');
    if (btnLiveBack) {
        btnLiveBack.addEventListener('click', function(e) {
            e.stopPropagation();
            if (window.app && window.app.closePlayer) {
                window.app.closePlayer();
            }
        });
    }

    // Timeline Click / Scrub
    var progressBar = document.getElementById('progress-bar-container');
    if (progressBar) {
        progressBar.addEventListener('click', function(e) {
            e.stopPropagation();
            var rect = progressBar.getBoundingClientRect();
            var pos = (e.clientX - rect.left) / rect.width;
            if (self.duration > 0) {
                self.seekTo(pos * self.duration, true);
            }
        });
    }

    // PC Mouse & Fullscreen UX (also hides PC-only buttons on Smart TV / Fire TV)
    if (this.isTizen || this.isAndroid) {
        var pcBtns = document.querySelectorAll('.pc-only-btn');
        for (var pb = 0; pb < pcBtns.length; pb++) {
            pcBtns[pb].style.display = 'none';
        }
    } else {
        var btnVodFs = document.getElementById('btn-vod-fullscreen');
        if (btnVodFs) {
            btnVodFs.addEventListener('click', function(e) {
                e.stopPropagation();
                self.toggleFullscreen();
            });
        }
        var btnPcFs = document.getElementById('btn-pc-fullscreen');
        if (btnPcFs) {
            btnPcFs.addEventListener('click', function(e) {
                e.stopPropagation();
                self.toggleFullscreen();
            });
        }

        var playerView = document.getElementById('player-view');
        if (playerView) {
            var lastMove = 0;
            playerView.addEventListener('mousemove', function() {
                var now = Date.now();
                if (now - lastMove < 350) return;
                lastMove = now;
                if (self.isLive) {
                    self.showLiveBanner(3500, true);
                } else {
                    self.showOSD(false);
                }
            });
        }

        if (this.videoElement) {
            this.videoElement.addEventListener('click', function(e) {
                e.stopPropagation();
                if (self.isLive) {
                    self.toggleLiveBanner();
                } else {
                    self.togglePlayPause();
                }
            });
            this.videoElement.addEventListener('dblclick', function(e) {
                e.stopPropagation();
                self.toggleFullscreen();
            });
        }
    }
};

VideoPlayer.prototype.toggleFullscreen = function() {
    if (this.isTizen) return;
    try {
        var docEl = document.documentElement;
        var fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (!fsEl) {
            if (docEl.requestFullscreen) docEl.requestFullscreen();
            else if (docEl.webkitRequestFullscreen) docEl.webkitRequestFullscreen();
        } else {
            if (document.exitFullscreen) document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        }
    } catch (e) {}
};

VideoPlayer.prototype.play = function(stream, streamUrl, resumeTime, nextCallback, prevCallback) {
    var self = this;
    this.currentStream = stream;
    this.currentUrl = streamUrl;
    this.onNextEpisode = nextCallback || null;
    this.onPrevEpisode = prevCallback || null;
    this.duration = 0;
    this.currentTime = 0;
    this.channelDigits = '';
    this._proxyRetried = false;
    this._liveReconnects = 0;
    this._lastLiveVideoTime = -1;
    var numBadge = document.getElementById('live-channel-num-badge');
    if (numBadge) numBadge.style.display = 'none';

    // Detect if stream is Live TV
    this.isLive = (stream.section === 'live' || (window.app && window.app.currentSection === 'live'));

    this.showSpinner(true);
    this.hideError();

    // Setup mode-specific HUDs
    var vodHud = document.getElementById('player-vod-hud');
    var liveHud = document.getElementById('player-live-hud');

    if (this.isLive) {
        if (vodHud) vodHud.style.display = 'none';
        if (liveHud) liveHud.style.display = 'block';
        this.closeLiveGuide();
        this.closeLiveEpgPanel();
        try {
            this.updateLiveBannerInfo();
        } catch (e) {
            console.error('[Player] updateLiveBannerInfo err:', e);
        }
        this.showLiveBanner(5000);
    } else {
        if (liveHud) liveHud.style.display = 'none';
        if (vodHud) vodHud.style.display = 'block';
        this.closeEpisodesDrawer();
        try {
            this.updateVodInfo();
        } catch (e) {
            console.error('[Player] updateVodInfo err:', e);
        }
        this.showOSD(false);
    }

    console.log('[Player] Playing (' + (this.isLive ? 'LIVE' : 'VOD') + '): ' + (stream.name || 'Stream') + ' -> ' + streamUrl);

    if (this.isTizen) {
        this.playTizenAvplay(streamUrl, resumeTime);
    } else if (this.isAndroid) {
        this.playAndroidExo(streamUrl, resumeTime);
    } else {
        this.playHtml5(streamUrl, resumeTime);
    }

    this.startProgressTracker();
};

VideoPlayer.prototype.playHtml5 = function(url, resumeTime) {
    var self = this;
    if (!this.videoElement) return;

    this.stopPlayback();

    document.documentElement.classList.remove('player-active');
    document.body.classList.remove('player-active');
    document.body.classList.add('html5-player-active');
    var avObj = document.getElementById('av-player');
    if (avObj) avObj.style.display = 'none';
    this.videoElement.style.display = 'block';

    var isHls = url.indexOf('.m3u8') !== -1 || url.indexOf('/live/') !== -1;

    // On PC HTTP server, route HLS directly via /proxy so hls.js never stalls on CORS redirects
    if (isHls && !this.isTizen && !this._proxyRetried && url.indexOf('/proxy?url=') === -1 && window.location.protocol.indexOf('http') === 0 && url.indexOf('http') === 0) {
        this._proxyRetried = true;
        url = '/proxy?url=' + encodeURIComponent(url);
    }

    if (isHls && window.Hls && window.Hls.isSupported()) {
        var hlsResumeApplied = false;
        var netRetries = 0;
        var mediaRetries = 0;
        this.hls = new window.Hls({
            enableWorker: true,
            lowLatencyMode: false,
            liveSyncDurationCount: 3,
            liveMaxLatencyDurationCount: 10,
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            backBufferLength: 15,
            manifestLoadingMaxRetry: 5,
            manifestLoadingRetryDelay: 1000,
            levelLoadingMaxRetry: 5,
            fragLoadingMaxRetry: 5,
            fragLoadingRetryDelay: 1000
        });
        this.hls.loadSource(url);
        this.hls.attachMedia(this.videoElement);
        this.hls.on(window.Hls.Events.MANIFEST_PARSED, function() {
            if (!hlsResumeApplied && resumeTime && resumeTime > 5) {
                hlsResumeApplied = true;
                try { self.videoElement.currentTime = resumeTime; } catch (e) {}
            }
            var p = self.videoElement.play();
            if (p && p.catch) {
                p.catch(function(e) { console.warn('Autoplay caught:', e); });
            }
            self.showSpinner(false);
            self.isPlaying = true;
            self.updatePlayPauseIcon();
        });
        this.hls.on(window.Hls.Events.LEVEL_LOADED, function(event, data) {
            if (data && data.details && isFinite(data.details.totalduration) && data.details.totalduration > 0) {
                self.duration = data.details.totalduration;
                self.updateTimeDisplay();
            }
        });
        this.hls.on(window.Hls.Events.ERROR, function(event, data) {
            if (!data) return;
            if (data.details === 'bufferStalledError' && self.isLive) {
                self.armLiveStallWatchdog();
                return;
            }
            if (data.fatal) {
                if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 3) {
                    mediaRetries++;
                    console.warn('[HLS] Recovering media error (' + mediaRetries + ')');
                    self.hls.recoverMediaError();
                    return;
                }
                if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && netRetries < 2) {
                    netRetries++;
                    console.warn('[HLS] Recovering network error (' + netRetries + ')');
                    self.hls.startLoad();
                    return;
                }
                var canProxy = !self.isTizen && !self._proxyRetried && url.indexOf('/proxy?url=') === -1 && window.location.protocol.indexOf('http') === 0;
                if (canProxy && url.indexOf('http') === 0) {
                    self._proxyRetried = true;
                    console.warn('[HLS] Fatal error, retrying via PC proxy:', data.details);
                    self.playHtml5('/proxy?url=' + encodeURIComponent(url), resumeTime);
                    return;
                }
                if (self.isLive && self.reconnectLiveStream()) {
                    return;
                }
                if (self.isLive && url.indexOf('.m3u8') !== -1) {
                    self.handleError('No se pudo cargar la señal en vivo');
                } else {
                    self.handleError('Error al reproducir el stream');
                }
            }
        });
    } else {
        var resumeApplied = false;
        var playStarted = false;
        this.videoElement.src = url;
        this.videoElement.load();

        this.videoElement.onloadedmetadata = function() {
            self.videoElement.onloadedmetadata = null;
            if (isFinite(self.videoElement.duration) && self.videoElement.duration > 0) {
                self.duration = self.videoElement.duration;
            }
            if (!resumeApplied && resumeTime && resumeTime > 5) {
                resumeApplied = true;
                try { self.videoElement.currentTime = resumeTime; } catch (e) {}
            }
            if (!playStarted) {
                playStarted = true;
                var p = self.videoElement.play();
                if (p && p.catch) {
                    p.catch(function(e) { console.warn('Autoplay caught:', e); });
                }
            }
            self.updateTimeDisplay();
        };

        this.videoElement.oncanplay = function() {
            self.videoElement.oncanplay = null;
            if (!playStarted) {
                playStarted = true;
                var p = self.videoElement.play();
                if (p && p.catch) {
                    p.catch(function(e) { console.warn('Autoplay caught:', e); });
                }
            }
            self.showSpinner(false);
            self.isPlaying = true;
            self.updatePlayPauseIcon();
            self.updateTimeDisplay();
        };
    }
};

VideoPlayer.prototype.playAndroidExo = function(url, resumeTime) {
    var self = this;
    try {
        if (window.AndroidPlayer && window.AndroidPlayer.stop) {
            window.AndroidPlayer.stop();
        }
        document.documentElement.classList.add('player-active');
        document.body.classList.add('player-active');
        document.body.classList.remove('html5-player-active');

        if (self.videoElement) self.videoElement.style.display = 'none';
        var avObj = document.getElementById('av-player');
        if (avObj) avObj.style.display = 'none';

        var retriedTs = false;
        window.__androidPlayerEvent = function(type, posMs, durMs, msg) {
            var pv = document.getElementById('player-view');
            if (!pv || !pv.classList.contains('active')) return;

            if (type === 'bufferingStart') {
                self.showSpinner(true);
                if (self.isLive) self.armLiveStallWatchdog();
            } else if (type === 'bufferingEnd') {
                self.showSpinner(false);
                self.clearLiveStallWatchdog();
            } else if (type === 'ready') {
                self.showSpinner(false);
                self.clearLiveStallWatchdog();
                if (durMs > 0) self.duration = durMs / 1000;
                if (posMs > 0) self.currentTime = posMs / 1000;
                self.isPlaying = true;
                self.updatePlayPauseIcon();
                self.updateTimeDisplay();
                if (self.isLive) {
                    clearTimeout(self.liveHealthyTimer);
                    self.liveHealthyTimer = setTimeout(function() {
                        self._liveReconnects = 0;
                    }, 15000);
                }
            } else if (type === 'time') {
                if (posMs >= 0) self.currentTime = posMs / 1000;
                if (durMs > 0) self.duration = durMs / 1000;
                if (self.isLive && posMs > 0) self.clearLiveStallWatchdog();
                self.onTimeUpdate();
            } else if (type === 'playing') {
                self.isPlaying = true;
                self.showSpinner(false);
                self.clearLiveStallWatchdog();
                self.updatePlayPauseIcon();
            } else if (type === 'paused') {
                self.isPlaying = false;
                self.updatePlayPauseIcon();
            } else if (type === 'ended') {
                if (self.isLive) {
                    self.reconnectLiveStream();
                } else if (self.onNextEpisode) {
                    self.onNextEpisode();
                } else {
                    self.stopPlayback();
                }
            } else if (type === 'error') {
                console.error('[AndroidExo] error:', msg);
                if (self.isLive && !retriedTs && url.indexOf('.m3u8') !== -1) {
                    retriedTs = true;
                    var tsUrl = url.replace(/\.m3u8(\?|$)/, '.ts$1');
                    console.log('[AndroidExo] Retrying live with .ts URL:', tsUrl);
                    window.AndroidPlayer.openAndPlay(tsUrl, 0, true);
                    return;
                }
                if (self.isLive && self.reconnectLiveStream()) {
                    return;
                }
                self.fallbackToHtml5(url, resumeTime);
            }
        };

        window.AndroidPlayer.openAndPlay(url, Math.floor((resumeTime || 0) * 1000), !!this.isLive);
    } catch (err) {
        console.warn('[AndroidExo] exception, falling back:', err);
        this.fallbackToHtml5(url, resumeTime);
    }
};

VideoPlayer.prototype.playTizenAvplay = function(url, resumeTime) {
    var self = this;
    try {
        var avplay = window.webapis.avplay;
        try { avplay.stop(); } catch(e) {}
        try { avplay.close(); } catch(e) {}

        document.documentElement.classList.add('player-active');
        document.body.classList.add('player-active');
        document.body.classList.remove('html5-player-active');

        if (self.videoElement) {
            self.videoElement.style.display = 'none';
        }
        var avObj = document.getElementById('av-player');
        if (avObj) {
            avObj.style.display = 'block';
        }

        console.log('[AVPlay] Opening URL: ' + url);
        avplay.open(url);
        avplay.setDisplayRect(0, 0, 1920, 1080);
        try {
            avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
        } catch (e) {}

        var listener = {
            onbufferingstart: function() { 
                self.showSpinner(true);
                if (self.isLive) self.armLiveStallWatchdog();
            },
            onbufferingcomplete: function() { 
                self.showSpinner(false);
                self.clearLiveStallWatchdog();
            },
            oncurrentplaytime: function(time) {
                self.clearLiveStallWatchdog();
                self.currentTime = time / 1000;
                self.onTimeUpdate();
            },
            onerror: function(err) {
                console.error('[AVPlay] Listener error:', err);
                if (self.isLive && url.indexOf('.m3u8') !== -1) {
                    var tsUrl = url.replace(/\.m3u8(\?|$)/, '.ts$1');
                    console.log('[AVPlay] Retrying live with .ts URL:', tsUrl);
                    self.playTizenAvplay(tsUrl, 0);
                    return;
                }
                if (self.isLive && self.reconnectLiveStream()) {
                    return;
                }
                self.fallbackToHtml5(url, resumeTime);
            },
            onstreamcompleted: function() {
                if (self.isLive) {
                    self.reconnectLiveStream();
                } else if (self.onNextEpisode) {
                    self.onNextEpisode();
                } else {
                    self.stopPlayback();
                }
            }
        };

        avplay.setListener(listener);
        avplay.prepareAsync(function() {
            var dur = avplay.getDuration();
            if (isFinite(dur) && dur > 0) {
                self.duration = dur / 1000;
            }
            if (resumeTime && resumeTime > 5) {
                try { avplay.seekTo(Math.floor(resumeTime * 1000)); } catch (e) {}
            }
            avplay.play();
            self.isPlaying = true;
            self.showSpinner(false);
            self.updatePlayPauseIcon();
            self.updateTimeDisplay();
        }, function(err) {
            console.warn('[AVPlay] prepareAsync failed:', err);
            if (self.isLive && url.indexOf('.m3u8') !== -1) {
                var tsUrl = url.replace(/\.m3u8(\?|$)/, '.ts$1');
                console.log('[AVPlay] Retrying live with .ts URL:', tsUrl);
                self.playTizenAvplay(tsUrl, 0);
                return;
            }
            self.fallbackToHtml5(url, resumeTime);
        });
    } catch (err) {
        console.warn('[AVPlay] exception, falling back:', err);
        self.fallbackToHtml5(url, resumeTime);
    }
};

VideoPlayer.prototype.fallbackToHtml5 = function(url, resumeTime) {
    console.log('[Player] Falling back to HTML5 / Hls player');
    document.documentElement.classList.remove('player-active');
    document.body.classList.remove('player-active');
    document.body.classList.add('html5-player-active');

    var avObj = document.getElementById('av-player');
    if (avObj) avObj.style.display = 'none';
    if (this.videoElement) this.videoElement.style.display = 'block';
    this.playHtml5(url, resumeTime);
};

VideoPlayer.prototype.togglePlayPause = function() {
    if (this.isTizen) {
        try {
            var state = window.webapis.avplay.getState();
            if (state === 'PLAYING') {
                window.webapis.avplay.pause();
                this.isPlaying = false;
            } else {
                window.webapis.avplay.play();
                this.isPlaying = true;
            }
        } catch (e) {
            this.isPlaying = !this.isPlaying;
        }
    } else if (this.isAndroid && window.AndroidPlayer) {
        if (this.isPlaying) {
            window.AndroidPlayer.pause();
            this.isPlaying = false;
        } else {
            window.AndroidPlayer.resume();
            this.isPlaying = true;
        }
    } else if (this.videoElement) {
        if (this.videoElement.paused) {
            var p = this.videoElement.play();
            if (p && p.catch) p.catch(function() {});
            this.isPlaying = true;
        } else {
            this.videoElement.pause();
            this.isPlaying = false;
        }
    } else {
        this.isPlaying = !this.isPlaying;
    }

    this.updatePlayPauseIcon();
    this.showCenterAction(this.isPlaying ? '▶' : '⏸', this.isPlaying ? 'Reanudar' : 'Pausa');

    if (!this.isLive) {
        this.showOSD(!this.isPlaying); // If paused, keep OSD on screen
    }
};

VideoPlayer.prototype.seekRelative = function(seconds) {
    if (this.isLive) return; // Live TV does not seek with arrows

    var current = this.currentTime;
    if (!this.isTizen && !this.isAndroid && this.videoElement && isFinite(this.videoElement.currentTime)) {
        current = this.videoElement.currentTime;
    }
    var target = current + seconds;
    this.seekTo(target);
};

VideoPlayer.prototype.checkPcVideoCodec = function() {
    var self = this;
    if (this.isTizen || !this.videoElement || this.isLive) return;
    clearTimeout(this.codecCheckTimer);
    this.codecCheckTimer = setTimeout(function() {
        if (!self.videoElement || self.isLive) return;
        var pView = document.getElementById('player-view');
        if (!pView || !pView.classList.contains('active')) return;
        if (self.videoElement.readyState >= 1 && self.videoElement.videoWidth === 0) {
            self.showSpinner(false);
            self.handleError('Solo audio en PC: este archivo (.MKV/HEVC) no tiene códec de video compatible en navegador. Funciona completo en tu TV Samsung o copiando el enlace en VLC.');
        }
    }, 2200);
};

VideoPlayer.prototype.seekTo = function(seconds, isBarClick) {
    if (seconds < 0) seconds = 0;
    if (this.duration > 0 && seconds > this.duration) seconds = this.duration;

    var diff = seconds - this.currentTime;
    this.currentTime = seconds;

    if (this.isTizen) {
        try {
            window.webapis.avplay.seekTo(Math.floor(seconds * 1000), function() {
                console.log('[AVPlay] seekTo success');
            }, function(err) {
                console.warn('[AVPlay] seekTo error:', err);
            });
        } catch (e) {
            console.warn('[AVPlay] seekTo exception:', e);
        }
    } else if (this.isAndroid && window.AndroidPlayer) {
        try {
            window.AndroidPlayer.seekTo(Math.floor(seconds * 1000));
        } catch (e) {}
    } else if (this.videoElement) {
        try {
            this.videoElement.currentTime = seconds;
        } catch (e) {}
    }

    this.updateTimeDisplay();
    var pulseText = isBarClick ? this.formatTime(seconds) : (diff >= 0 ? '+10s' : '-10s');
    this.showCenterAction(diff >= 0 ? '⏩' : '⏪', pulseText);
    this.showOSD(!this.isPlaying);
};

VideoPlayer.prototype.showCenterAction = function(icon, text) {
    var indicator = document.getElementById('center-action-indicator');
    var iconEl = document.getElementById('center-action-icon');
    var textEl = document.getElementById('center-action-text');
    if (!indicator) return;

    if (iconEl) iconEl.textContent = icon || '';
    if (textEl) textEl.textContent = text || '';

    indicator.classList.remove('pulse');
    void indicator.offsetWidth; // Force CSS reflow for animation restart
    indicator.classList.add('pulse');

    clearTimeout(this.actionPulseTimeout);
    this.actionPulseTimeout = setTimeout(function() {
        indicator.classList.remove('pulse');
    }, 1100);
};

VideoPlayer.prototype.updatePlayPauseIcon = function() {
    var icon = document.getElementById('icon-play-pause');
    var text = document.getElementById('text-play-pause');
    if (icon) icon.textContent = this.isPlaying ? '⏸' : '▶';
    if (text) text.textContent = this.isPlaying ? 'Pausar' : 'Reanudar';
};

/* ==========================================================
   A. NETFLIX / PRIME VIDEO VOD HUD METHODS
   ========================================================== */
VideoPlayer.prototype.updateVodInfo = function() {
    if (!this.currentStream) return;
    var titleEl = document.getElementById('vod-title');
    var subEl = document.getElementById('vod-subtitle');
    var backTitle = document.getElementById('vod-back-title');
    var btnEp = document.getElementById('btn-player-episodes');
    var btnNext = document.getElementById('btn-next-ep');

    var isSeries = (this.episodesList && this.episodesList.length > 0) || this.onNextEpisode || this.onPrevEpisode;

    if (titleEl) {
        titleEl.textContent = this.currentStream.name || 'Reproduciendo';
    }
    if (subEl) {
        if (this.currentSeries && this.currentSeries.name) {
            subEl.textContent = this.currentSeries.name + (this.currentStream.num ? (' • Cap. ' + this.currentStream.num) : '');
        } else {
            subEl.textContent = 'MAGG IPTV';
        }
    }
    if (backTitle) {
        backTitle.textContent = isSeries ? 'Volver a Episodios' : 'Volver';
    }
    if (btnEp) {
        btnEp.style.display = (this.episodesList && this.episodesList.length > 0) ? 'flex' : 'none';
    }
    var topBtnEp = document.getElementById('vod-btn-top-episodes');
    if (topBtnEp) {
        topBtnEp.style.display = (this.episodesList && this.episodesList.length > 0) ? 'flex' : 'none';
    }
    if (btnNext) {
        btnNext.style.display = this.onNextEpisode ? 'flex' : 'none';
    }

    this.updateClock();
};

VideoPlayer.prototype.showOSD = function(keepOpen) {
    var self = this;
    var hud = document.getElementById('player-vod-hud');
    if (!hud) return;

    hud.classList.add('visible');
    this.updateClock();
    clearTimeout(this.osdTimeout);

    if (keepOpen || !this.isPlaying) return;

    this.osdTimeout = setTimeout(function() {
        var drawer = document.getElementById('vod-episodes-drawer');
        if (drawer && drawer.classList.contains('active')) return;
        var trackModal = document.getElementById('track-modal');
        if (trackModal && trackModal.classList.contains('active')) return;

        self.hideOSD();
    }, 4000);
};

VideoPlayer.prototype.hideOSD = function() {
    var hud = document.getElementById('player-vod-hud');
    if (hud) hud.classList.remove('visible');
    clearTimeout(this.osdTimeout);
};

VideoPlayer.prototype.toggleEpisodesDrawer = function() {
    var drawer = document.getElementById('vod-episodes-drawer');
    if (!drawer) return;
    if (drawer.classList.contains('active')) {
        this.closeEpisodesDrawer();
    } else {
        this.openEpisodesDrawer();
    }
};

VideoPlayer.prototype.openEpisodesDrawer = function() {
    var self = this;
    var drawer = document.getElementById('vod-episodes-drawer');
    if (!drawer || !this.episodesList || this.episodesList.length === 0) return;

    this.renderEpisodesDrawer();
    drawer.classList.add('active');
    this.showOSD(true);

    setTimeout(function() {
        var activeEp = drawer.querySelector('.drawer-ep-card.now-playing') || drawer.querySelector('.drawer-ep-card');
        if (activeEp) window.nav.setFocus(activeEp);
    }, 100);
};

VideoPlayer.prototype.closeEpisodesDrawer = function() {
    var drawer = document.getElementById('vod-episodes-drawer');
    if (drawer) drawer.classList.remove('active');
    var btnEp = document.getElementById('btn-player-episodes');
    if (btnEp) window.nav.setFocus(btnEp);
};

VideoPlayer.prototype.renderEpisodesDrawer = function() {
    var self = this;
    var list = document.getElementById('player-episodes-list');
    var seriesTitle = document.getElementById('drawer-series-name');
    if (!list) return;

    if (seriesTitle && this.currentSeries) {
        seriesTitle.textContent = this.currentSeries.name || 'Episodios';
    }

    list.innerHTML = '';
    this.episodesList.forEach(function(ep, idx) {
        var card = document.createElement('div');
        card.className = 'drawer-ep-card focusable' + (idx === self.currentEpisodeIndex ? ' now-playing' : '');
        card.dataset.index = idx;

        var numText = ep.episode_num ? 'Cap. ' + ep.episode_num : ('Episodio ' + (idx + 1));
        var titleText = ep.title || ('Episodio ' + (ep.episode_num || (idx + 1)));
        var badgeText = (idx === self.currentEpisodeIndex) ? '▶ Viendo' : 'Ver';

        card.innerHTML = 
            '<div class="drawer-ep-num">' + numText + '</div>' +
            '<div class="drawer-ep-title">' + titleText + '</div>' +
            '<div class="drawer-ep-badge">' + badgeText + '</div>';

        card.addEventListener('click', function(e) {
            e.stopPropagation();
            self.closeEpisodesDrawer();
            if (window.app && window.app.playEpisode) {
                window.app.playEpisode(ep, self.episodesList, idx);
            }
        });

        list.appendChild(card);
    });
};

/* ==========================================================
   B. TOTALPLAY LIVE TV HUD & QUICK GUIDE METHODS
   ========================================================== */
VideoPlayer.prototype.updateLiveBannerInfo = function() {
    if (!this.currentStream) return;
    var numEl = document.getElementById('live-banner-num');
    var titleEl = document.getElementById('live-banner-title');
    var catEl = document.getElementById('live-banner-category');
    var logoEl = document.getElementById('live-banner-logo');

    if (numEl) numEl.textContent = this.currentStream.num ? ('#' + this.currentStream.num) : '';
    if (titleEl) titleEl.textContent = this.currentStream.name || 'Canal en Vivo';

    if (catEl) {
        var catName = 'En Vivo';
        if (window.app && window.app.categories) {
            for (var i = 0; i < window.app.categories.length; i++) {
                if (window.app.categories[i].category_id === this.currentStream.category_id) {
                    catName = window.app.categories[i].category_name;
                    break;
                }
            }
        }
        catEl.textContent = catName;
    }

    if (logoEl) {
        var icon = this.currentStream.stream_icon || this.currentStream.cover;
        if (icon) {
            logoEl.src = icon;
            logoEl.style.display = 'block';
        } else {
            logoEl.style.display = 'none';
        }
    }

    // Reset EPG fields before async fetch
    var nowEl = document.getElementById('live-banner-now');
    var nextEl = document.getElementById('live-banner-next');
    var epgBar = document.getElementById('live-banner-epg-fill');
    if (nowEl) nowEl.textContent = 'En Vivo • Cargando programación...';
    if (nextEl) nextEl.textContent = '';
    if (epgBar) epgBar.style.width = '0%';

    this.fetchLiveBannerEpg(this.currentStream);
    this.updateClock();
};

VideoPlayer.prototype.fetchLiveBannerEpg = function(stream) {
    var self = this;
    if (!stream || !window.api || (window.app && window.app.isDemo)) return;
    var streamId = stream.stream_id || stream.id;
    if (!streamId) return;

    clearTimeout(this.epgFetchTimer);
    this.epgFetchTimer = setTimeout(function() {
        window.api.getShortEpg(streamId, 6).then(function(list) {
            // Ensure user is still watching the same channel
            var curId = self.currentStream ? (self.currentStream.stream_id || self.currentStream.id) : null;
            if (String(curId) !== String(streamId)) return;

            self.currentEpgList = list || [];
            var nowEl = document.getElementById('live-banner-now');
            var nextEl = document.getElementById('live-banner-next');
            var epgBar = document.getElementById('live-banner-epg-fill');

            if (list && list.length > 0) {
                var cur = list[0];
                var timeRange = (cur.startStr && cur.endStr) ? (' (' + cur.startStr + ' - ' + cur.endStr + ')') : '';
                if (nowEl) nowEl.textContent = 'Ahora: ' + (cur.title || 'En emisión') + timeRange;
                if (epgBar) epgBar.style.width = (cur.progress || 0) + '%';

                if (list.length > 1 && nextEl) {
                    nextEl.textContent = 'Siguiente: ' + (list[1].title || '') + (list[1].startStr ? (' (' + list[1].startStr + ')') : '');
                } else if (nextEl) {
                    nextEl.textContent = '';
                }
            } else {
                if (nowEl) nowEl.textContent = 'Transmisión en vivo';
                if (nextEl) nextEl.textContent = '';
                if (epgBar) epgBar.style.width = '0%';
            }

            self.renderLiveEpgPanel(stream, self.currentEpgList);
        }).catch(function() {
            var nowEl = document.getElementById('live-banner-now');
            if (nowEl) nowEl.textContent = 'Transmisión en vivo';
        });
    }, 350);
};

VideoPlayer.prototype.toggleLiveEpgPanel = function() {
    var panel = document.getElementById('live-epg-panel');
    if (!panel) return;
    if (panel.classList.contains('active')) {
        this.closeLiveEpgPanel();
    } else {
        this.renderLiveEpgPanel(this.currentStream, this.currentEpgList || []);
        panel.classList.add('active');
    }
};

VideoPlayer.prototype.closeLiveEpgPanel = function() {
    var panel = document.getElementById('live-epg-panel');
    if (panel) panel.classList.remove('active');
};

VideoPlayer.prototype.renderLiveEpgPanel = function(stream, list) {
    var titleEl = document.getElementById('epg-panel-channel-title');
    var listEl = document.getElementById('epg-panel-list');
    if (titleEl && stream) titleEl.textContent = stream.name || 'Guía del Canal';
    if (!listEl) return;

    if (!list || list.length === 0) {
        listEl.innerHTML = '<div style="color:#94a3b8; padding:20px; font-size:15px;">Guía de programación no disponible para este canal</div>';
        return;
    }

    var html = '';
    for (var i = 0; i < list.length; i++) {
        var item = list[i];
        var isNow = (i === 0);
        html += '<div class="epg-panel-item' + (isNow ? ' now' : '') + '">' +
            '<div class="epg-panel-time">' + (isNow ? '🔴 AHORA' : (item.startStr || '--:--')) + '</div>' +
            '<div class="epg-panel-info">' +
                '<div class="epg-panel-prog">' + (item.title || 'Sin título') + '</div>' +
                (item.startStr && item.endStr ? '<div class="epg-panel-range">' + item.startStr + ' — ' + item.endStr + '</div>' : '') +
                (isNow ? '<div class="epg-panel-bar"><div class="epg-panel-bar-fill" style="width:' + (item.progress || 0) + '%"></div></div>' : '') +
            '</div>' +
        '</div>';
    }
    listEl.innerHTML = html;
};

VideoPlayer.prototype.showLiveBanner = function(durationMs, skipRefresh) {
    var banner = document.getElementById('live-channel-banner');
    var liveBack = document.getElementById('live-btn-back');
    if (!banner) return;

    if (!skipRefresh) {
        this.updateLiveBannerInfo();
    } else {
        this.updateClock();
    }
    banner.classList.add('visible');
    if (liveBack && !this.isTizen) liveBack.classList.add('visible');

    clearTimeout(this.liveBannerTimeout);
    var dur = durationMs || 4000;
    this.liveBannerTimeout = setTimeout(function() {
        banner.classList.remove('visible');
        if (liveBack) liveBack.classList.remove('visible');
    }, dur);
};

VideoPlayer.prototype.hideLiveBanner = function() {
    var banner = document.getElementById('live-channel-banner');
    var liveBack = document.getElementById('live-btn-back');
    if (banner) banner.classList.remove('visible');
    if (liveBack) liveBack.classList.remove('visible');
    clearTimeout(this.liveBannerTimeout);
};

VideoPlayer.prototype.toggleLiveBanner = function() {
    var banner = document.getElementById('live-channel-banner');
    if (!banner) return;
    if (banner.classList.contains('visible')) {
        this.hideLiveBanner();
    } else {
        this.showLiveBanner(5000);
    }
};

VideoPlayer.prototype.showToast = function(text, durationMs) {
    var toast = document.getElementById('live-toast');
    var textEl = document.getElementById('live-toast-text');
    if (!toast || !textEl) return;
    textEl.textContent = text;
    toast.style.display = 'block';
    clearTimeout(this.toastTimeout);
    this.toastTimeout = setTimeout(function() {
        toast.style.display = 'none';
    }, durationMs || 2500);
};

VideoPlayer.prototype.handleNumberInput = function(digit) {
    var self = this;
    if (!this.isLive) return;

    if (!this.channelDigits) this.channelDigits = '';
    this.channelDigits += String(digit);

    var badge = document.getElementById('live-channel-num-badge');
    var digitsEl = document.getElementById('live-channel-num-digits');
    if (badge && digitsEl) {
        digitsEl.textContent = this.channelDigits;
        badge.style.display = 'flex';
    }

    clearTimeout(this.numInputTimeout);
    this.numInputTimeout = setTimeout(function() {
        self.submitNumberInput();
    }, 2000);
};

VideoPlayer.prototype.submitNumberInput = function() {
    clearTimeout(this.numInputTimeout);
    var badge = document.getElementById('live-channel-num-badge');
    if (badge) badge.style.display = 'none';

    if (this.channelDigits && window.app && window.app.tuneByNumber) {
        var num = this.channelDigits;
        this.channelDigits = '';
        window.app.tuneByNumber(num);
    } else {
        this.channelDigits = '';
    }
};

VideoPlayer.prototype.openLiveGuide = function() {
    var guide = document.getElementById('live-quick-guide');
    if (!guide) return;

    this.renderLiveGuideCategories();
    this.renderLiveGuideChannels(this.liveSelectedCategory);
    guide.classList.add('active');

    // Focus the active channel item or first item
    setTimeout(function() {
        var activeItem = guide.querySelector('.quick-chan-item.active') || guide.querySelector('.quick-chan-item');
        if (activeItem) window.nav.setFocus(activeItem);
    }, 100);
};

VideoPlayer.prototype.closeLiveGuide = function() {
    var guide = document.getElementById('live-quick-guide');
    if (guide) guide.classList.remove('active');
};

VideoPlayer.prototype.renderLiveGuideCategories = function() {
    var self = this;
    var container = document.getElementById('quick-categories-list');
    if (!container || !window.app) return;

    container.innerHTML = '';

    // "Todos los canales" category item
    var allItem = document.createElement('div');
    allItem.className = 'quick-cat-item focusable' + (this.liveSelectedCategory === 'all' ? ' active' : '');
    allItem.textContent = '🌟 Todos los Canales';
    allItem.addEventListener('click', function(e) {
        e.stopPropagation();
        self.liveSelectedCategory = 'all';
        self.updateGuideCatSelection(allItem, 'Todos los Canales');
        self.renderLiveGuideChannels('all');
    });
    container.appendChild(allItem);

    var cats = window.app.categories || [];
    cats.forEach(function(cat) {
        var item = document.createElement('div');
        item.className = 'quick-cat-item focusable' + (self.liveSelectedCategory === cat.category_id ? ' active' : '');
        item.textContent = cat.category_name;
        item.addEventListener('click', function(e) {
            e.stopPropagation();
            self.liveSelectedCategory = cat.category_id;
            self.updateGuideCatSelection(item, cat.category_name);
            self.renderLiveGuideChannels(cat.category_id);
        });
        container.appendChild(item);
    });
};

VideoPlayer.prototype.updateGuideCatSelection = function(activeEl, catName) {
    var container = document.getElementById('quick-categories-list');
    if (container) {
        var items = container.querySelectorAll('.quick-cat-item');
        for (var i = 0; i < items.length; i++) items[i].classList.remove('active');
    }
    if (activeEl) activeEl.classList.add('active');

    var headerTitle = document.getElementById('quick-current-cat-name');
    if (headerTitle) headerTitle.textContent = catName || 'Canales';
};

VideoPlayer.prototype.renderLiveGuideChannels = function(categoryId) {
    var self = this;
    var container = document.getElementById('quick-channels-list');
    if (!container || !window.app) return;

    container.innerHTML = '';

    var channels = window.app.rawStreams || window.app.displayedStreams || [];
    if (categoryId && categoryId !== 'all') {
        channels = channels.filter(function(ch) {
            return String(ch.category_id) === String(categoryId);
        });
    }

    if (channels.length === 0) {
        container.innerHTML = '<div style="color:#94a3b8; padding:20px; font-size:14px;">No hay canales en esta categoría</div>';
        return;
    }

    var currentId = this.currentStream ? (this.currentStream.stream_id || this.currentStream.id) : null;

    channels.forEach(function(ch, idx) {
        var chId = ch.stream_id || ch.id;
        var isCurrent = (chId === currentId);

        var item = document.createElement('div');
        item.className = 'quick-chan-item focusable' + (isCurrent ? ' active' : '');
        item.innerHTML = 
            '<div class="quick-chan-num">' + (ch.num ? '#' + ch.num : (idx + 1)) + '</div>' +
            '<div class="quick-chan-name">' + (ch.name || 'Canal') + '</div>';

        item.addEventListener('click', function(e) {
            e.stopPropagation();
            self.closeLiveGuide();
            if (window.app && window.app.tuneChannel) {
                window.app.tuneChannel(ch);
            }
        });

        container.appendChild(item);
    });
};

/* ==========================================================
   COMMON UTILITIES & TRACK SELECTOR
   ========================================================= */
VideoPlayer.prototype.updateClock = function() {
    var now = new Date();
    var hh = String(now.getHours());
    var mm = String(now.getMinutes());
    if (hh.length < 2) hh = '0' + hh;
    if (mm.length < 2) mm = '0' + mm;
    var timeStr = hh + ':' + mm;

    var clockVod = document.getElementById('vod-clock');
    var clockLive = document.getElementById('live-banner-clock');
    if (clockVod) clockVod.textContent = timeStr;
    if (clockLive) clockLive.textContent = timeStr;
};

VideoPlayer.prototype.handleBack = function() {
    // ---------------------------------------------------------
    // A. LIVE TV MODE (One click exit! Zero chaos)
    // ---------------------------------------------------------
    if (this.isLive) {
        // 1. If numeric channel digits are active, cancel them
        if (this.channelDigits) {
            this.channelDigits = '';
            var badge = document.getElementById('live-channel-num-badge');
            if (badge) badge.style.display = 'none';
            clearTimeout(this.numInputTimeout);
            return true;
        }

        // 2. If track modal is open: close it
        var trackModal = document.getElementById('track-modal');
        if (trackModal && trackModal.classList.contains('active')) {
            trackModal.classList.remove('active');
            return true;
        }

        // 3. If live EPG side panel is open: close it
        var epgPanel = document.getElementById('live-epg-panel');
        if (epgPanel && epgPanel.classList.contains('active')) {
            this.closeLiveEpgPanel();
            return true;
        }

        // 4. If live quick guide is open: close it
        var guide = document.getElementById('live-quick-guide');
        if (guide && guide.classList.contains('active')) {
            this.closeLiveGuide();
            return true;
        }

        // 5. In any other case: EXIT LIVE TV TO MAIN CHANNELS GRID IMMEDIATELY!
        if (window.app && window.app.closePlayer) {
            window.app.closePlayer();
        }
        return true;
    }

    // ---------------------------------------------------------
    // B. VOD MODE (Películas & Series - Netflix Signature)
    // ---------------------------------------------------------
    // 1. If secondary modals open, close them
    var trackModal = document.getElementById('track-modal');
    if (trackModal && trackModal.classList.contains('active')) {
        trackModal.classList.remove('active');
        var btnAudio = document.getElementById('btn-audio') || document.getElementById('vod-btn-top-audio');
        if (btnAudio) window.nav.setFocus(btnAudio);
        return true;
    }

    var drawer = document.getElementById('vod-episodes-drawer');
    if (drawer && drawer.classList.contains('active')) {
        this.closeEpisodesDrawer();
        return true;
    }

    // 2. On PC: Esc/Backspace/Mouse-Back exits immediately; on TV: 2-step Netflix Back
    var vodHud = document.getElementById('player-vod-hud');
    var isHudVisible = vodHud && vodHud.classList.contains('visible');

    if ((this.isTizen || this.isAndroid) && isHudVisible) {
        this.hideOSD();
        return true;
    } else {
        if (window.app && window.app.closePlayer) {
            window.app.closePlayer();
        }
        return true;
    }
};

VideoPlayer.prototype.openTrackSelector = function(type) {
    var modal = document.getElementById('track-modal');
    var title = document.getElementById('track-modal-title');
    var list = document.getElementById('track-modal-list');
    if (!modal || !list) return;

    list.innerHTML = '';
    title.textContent = (type === 'audio') ? 'Seleccionar Idioma / Audio' : 'Seleccionar Subtítulos';

    var tracks = [];
    if (this.isTizen) {
        try {
            var avplay = window.webapis.avplay;
            var trackInfo = avplay.getTotalTrackInfo();
            if (trackInfo && trackInfo.length > 0) {
                for (var i = 0; i < trackInfo.length; i++) {
                    var t = trackInfo[i];
                    if (type === 'audio' && t.type === 'AUDIO') {
                        tracks.push({ index: t.index, label: t.extra_info || ('Audio ' + (tracks.length + 1)) });
                    } else if (type === 'subtitles' && t.type === 'TEXT') {
                        tracks.push({ index: t.index, label: t.extra_info || ('Subtítulo ' + (tracks.length + 1)) });
                    }
                }
            }
        } catch (e) {
            console.warn('Track info error:', e);
        }
    } else if (this.isAndroid && window.AndroidPlayer && window.AndroidPlayer.getTracksJson) {
        try {
            var allTracks = JSON.parse(window.AndroidPlayer.getTracksJson() || '[]');
            for (var j = 0; j < allTracks.length; j++) {
                if (allTracks[j].type === type) {
                    tracks.push({ index: allTracks[j].index, label: allTracks[j].label });
                }
            }
        } catch (e) {}
    }

    if (tracks.length === 0) {
        if (type === 'audio') {
            tracks = [
                { index: 0, label: 'Español Latino (Principal)' },
                { index: 1, label: 'Inglés Original' },
                { index: 2, label: 'Español España' }
            ];
        } else {
            tracks = [
                { index: -1, label: 'Desactivados (Off)' },
                { index: 0, label: 'Español' },
                { index: 1, label: 'Inglés' }
            ];
        }
    }

    var self = this;
    tracks.forEach(function(item) {
        var btn = document.createElement('button');
        btn.className = 'track-item focusable';
        btn.textContent = item.label;
        btn.addEventListener('click', function() {
            self.selectTrack(type, item.index);
            modal.classList.remove('active');
            self.showCenterAction('💬', item.label);
        });
        list.appendChild(btn);
    });

    modal.classList.add('active');
    setTimeout(function() {
        var first = list.querySelector('.track-item');
        if (first) window.nav.setFocus(first);
    }, 150);
};

VideoPlayer.prototype.selectTrack = function(type, index) {
    if (this.isTizen) {
        try {
            var trackType = (type === 'audio') ? 'AUDIO' : 'TEXT';
            window.webapis.avplay.setSelectTrack(trackType, index);
        } catch (e) {
            console.warn('setSelectTrack error:', e);
        }
    } else if (this.isAndroid && window.AndroidPlayer && window.AndroidPlayer.selectTrack) {
        try {
            window.AndroidPlayer.selectTrack(type, index);
        } catch (e) {}
    }
};

VideoPlayer.prototype.startProgressTracker = function() {
    var self = this;
    clearInterval(this.progressInterval);
    this.progressInterval = setInterval(function() {
        self.onTimeUpdate();
    }, 1000);
};

VideoPlayer.prototype.stopProgressTracker = function() {
    clearInterval(this.progressInterval);
};

VideoPlayer.prototype.onTimeUpdate = function() {
    var current = this.currentTime;
    if (!this.isTizen && !this.isAndroid && this.videoElement && !this.videoElement.seeking && isFinite(this.videoElement.currentTime)) {
        current = this.videoElement.currentTime;
        this.currentTime = current;
    }
    this.updateTimeDisplay();
};

VideoPlayer.prototype.updateTimeDisplay = function() {
    var curEl = document.getElementById('time-current');
    var durEl = document.getElementById('time-duration');
    var fillEl = document.getElementById('progress-bar-fill');

    if (curEl) curEl.textContent = this.formatTime(this.currentTime);

    if (durEl) {
        if (this.duration > 0) {
            durEl.textContent = this.formatTime(this.duration);
        } else {
            durEl.textContent = '00:00';
        }
    }

    if (fillEl && this.duration > 0) {
        var pct = Math.min((this.currentTime / this.duration) * 100, 100);
        fillEl.style.width = pct + '%';
    }
};

VideoPlayer.prototype.formatTime = function(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '00:00';
    var s = Math.floor(seconds);
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;

    var mm = m < 10 ? '0' + m : m;
    var ss = sec < 10 ? '0' + sec : sec;

    if (h > 0) {
        var hh = h < 10 ? '0' + h : h;
        return hh + ':' + mm + ':' + ss;
    }
    return mm + ':' + ss;
};

VideoPlayer.prototype.saveCurrentProgress = function() {
    if (this.currentStream && this.currentTime > 10 && this.duration > 0 && !this.isLive) {
        try {
            var streamId = this.currentStream.id || this.currentStream.stream_id;
            if (streamId) {
                var pct = this.currentTime / this.duration;
                var data = {
                    id: streamId,
                    currentTime: this.currentTime,
                    duration: this.duration,
                    savedAt: Date.now()
                };
                localStorage.setItem('resume_' + streamId, JSON.stringify(data));

                // Also update unified "magg_continue_watching" list
                var history = [];
                try {
                    history = JSON.parse(localStorage.getItem('magg_continue_watching') || '[]');
                } catch (e) { history = []; }

                var filtered = [];
                for (var i = 0; i < history.length; i++) {
                    if (String(history[i].id) !== String(streamId)) {
                        filtered.push(history[i]);
                    }
                }

                // Only keep in Continue Watching if not yet finished (< 95%)
                if (pct < 0.95) {
                    var section = (this.episodesList && this.episodesList.length > 0) ? 'series' : 'vod';
                    var displayTitle = this.currentStream.name || this.currentStream.title || 'Sin Título';
                    if (this.currentSeries && this.currentSeries.name && displayTitle.indexOf(this.currentSeries.name) === -1) {
                        displayTitle = this.currentSeries.name + ' - ' + displayTitle;
                    }
                    var coverImg = this.currentStream.stream_icon || this.currentStream.cover ||
                                   (this.currentSeries && this.currentSeries.info ? this.currentSeries.info.cover : '') || '';
                    filtered.unshift({
                        id: streamId,
                        stream_id: streamId,
                        name: displayTitle,
                        stream_icon: coverImg,
                        section: section,
                        currentTime: this.currentTime,
                        duration: this.duration,
                        savedAt: Date.now(),
                        streamData: this.currentStream
                    });
                }

                if (filtered.length > 30) filtered = filtered.slice(0, 30);
                localStorage.setItem('magg_continue_watching', JSON.stringify(filtered));
            }
        } catch (e) {}
    }
};

VideoPlayer.prototype.stop = function() {
    this.saveCurrentProgress();
    this.stopPlayback();
};

VideoPlayer.prototype.armLiveStallWatchdog = function() {
    var self = this;
    if (!this.isLive || this.liveStallTimer) return;
    this.liveStallTimer = setTimeout(function() {
        self.liveStallTimer = null;
        if (!self.isLive || !self.isPlaying) return;
        var pView = document.getElementById('player-view');
        if (!pView || !pView.classList.contains('active')) return;
        console.warn('[LiveWatchdog] Stream stalled >12s, reconnecting cleanly...');
        self.reconnectLiveStream();
    }, 12000);
};

VideoPlayer.prototype.clearLiveStallWatchdog = function() {
    if (this.liveStallTimer) {
        clearTimeout(this.liveStallTimer);
        this.liveStallTimer = null;
    }
};

VideoPlayer.prototype.reconnectLiveStream = function() {
    var self = this;
    if (!this.isLive || !this.currentUrl) return false;
    var pView = document.getElementById('player-view');
    if (!pView || !pView.classList.contains('active')) return false;

    this._liveReconnects = (this._liveReconnects || 0) + 1;
    if (this._liveReconnects > 5) {
        this.handleError('La señal en vivo se desconectó. Cambia de canal o reintenta.');
        return false;
    }

    this.clearLiveStallWatchdog();
    this.showSpinner(true);
    this.showToast('🔄 Reconectando señal en vivo (' + this._liveReconnects + '/5)...', 2500);

    var targetUrl = this.currentUrl;
    var isTizenMode = this.isTizen;
    var isAndroidMode = this.isAndroid;
    this.stopPlayback();

    // Restore player HUD visibility after stopPlayback cleanup
    var liveHud = document.getElementById('player-live-hud');
    if (liveHud) liveHud.style.display = 'block';
    this.showSpinner(true);

    clearTimeout(this.liveReconnectTimer);
    this.liveReconnectTimer = setTimeout(function() {
        var pv = document.getElementById('player-view');
        if (!pv || !pv.classList.contains('active') || !self.isLive) return;
        self._proxyRetried = false;
        if (isTizenMode) {
            self.playTizenAvplay(targetUrl, 0);
        } else if (isAndroidMode) {
            self.playAndroidExo(targetUrl, 0);
        } else {
            self.playHtml5(targetUrl, 0);
        }
        self.startProgressTracker();
    }, 800);

    return true;
};

VideoPlayer.prototype.stopPlayback = function() {
    this.isPlaying = false;
    clearTimeout(this.codecCheckTimer);
    clearTimeout(this.epgFetchTimer);
    clearTimeout(this.liveHealthyTimer);
    clearTimeout(this.liveReconnectTimer);
    this.clearLiveStallWatchdog();
    document.documentElement.classList.remove('player-active');
    document.body.classList.remove('player-active');
    document.body.classList.remove('html5-player-active');

    var avObj = document.getElementById('av-player');
    if (avObj) avObj.style.display = 'none';

    if (this.videoElement) {
        try {
            this.videoElement.onloadedmetadata = null;
            this.videoElement.oncanplay = null;
            this.videoElement.pause();
            this.videoElement.removeAttribute('src');
            this.videoElement.load();
        } catch (e) {}
        this.videoElement.style.display = 'none';
    }

    if (this.isTizen) {
        try {
            window.webapis.avplay.stop();
            window.webapis.avplay.close();
        } catch (e) {}
    }

    if (this.isAndroid && window.AndroidPlayer && window.AndroidPlayer.stop) {
        try {
            window.AndroidPlayer.stop();
        } catch (e) {}
    }

    if (this.hls) {
        try { this.hls.destroy(); } catch (e) {}
        this.hls = null;
    }

    this.closeLiveGuide();
    this.closeLiveEpgPanel();
    this.closeEpisodesDrawer();

    this.showSpinner(false);
    this.hideError();
    this.stopProgressTracker();
};

VideoPlayer.prototype.showSpinner = function(show) {
    if (this.spinnerElement) {
        this.spinnerElement.style.display = show ? 'flex' : 'none';
    }
};

VideoPlayer.prototype.handleError = function(msg) {
    this.showSpinner(false);
    if (this.errorElement) {
        this.errorElement.textContent = msg || 'Error al conectar con la señal';
        this.errorElement.style.display = 'block';
    }
};

VideoPlayer.prototype.hideError = function() {
    if (this.errorElement) {
        this.errorElement.style.display = 'none';
    }
};

window.player = new VideoPlayer();
