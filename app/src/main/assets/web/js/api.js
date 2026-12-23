/**
 * Xtream Codes IPTV API Client & ES5 Polyfills
 * Compatible with Tizen 2.4/3.0+ (Samsung 2016+) and all newer models (2018-2026)
 * Uses standard ES5 syntax & Promises for 100% WebKit/Chromium 47 compatibility
 */
'use strict';

// Polyfill Element.prototype.closest for Tizen 2.4 / older WebKit (2016 TVs)
if (typeof Element !== 'undefined' && !Element.prototype.closest) {
    Element.prototype.matches = Element.prototype.matches ||
        Element.prototype.msMatchesSelector ||
        Element.prototype.webkitMatchesSelector;
    Element.prototype.closest = function(s) {
        var el = this;
        do {
            if (el.matches && el.matches(s)) return el;
            el = el.parentElement || el.parentNode;
        } while (el !== null && el.nodeType === 1);
        return null;
    };
}

function XtreamAPI() {
    this.server = '';
    this.username = '';
    this.password = '';
    this.userInfo = null;
    this.serverInfo = null;
    this.isTizen = typeof window.tizen !== 'undefined';
    this.useProxy = !this.isTizen && window.location.protocol.indexOf('http') === 0;
    this._cache = {};
}

XtreamAPI.prototype.setCredentials = function(server, username, password) {
    this.server = server.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(this.server)) {
        this.server = 'http://' + this.server;
    }
    this.username = username.trim();
    this.password = password.trim();

    try {
        localStorage.setItem('iptv_server', this.server);
        localStorage.setItem('iptv_username', this.username);
        localStorage.setItem('iptv_password', this.password);
    } catch (e) {}
};

XtreamAPI.prototype.loadSavedCredentials = function() {
    try {
        var s = localStorage.getItem('iptv_server');
        var u = localStorage.getItem('iptv_username');
        var p = localStorage.getItem('iptv_password');
        if (s && u && p) {
            this.server = s;
            this.username = u;
            this.password = p;
            return true;
        }
    } catch (e) {}
    return false;
};

XtreamAPI.prototype.clearCredentials = function() {
    this.server = '';
    this.username = '';
    this.password = '';
    this.userInfo = null;
    this.serverInfo = null;
    this._cache = {};
    try {
        localStorage.removeItem('iptv_server');
        localStorage.removeItem('iptv_username');
        localStorage.removeItem('iptv_password');
    } catch (e) {}
};

XtreamAPI.prototype.clearCache = function(prefix) {
    if (!prefix) {
        this._cache = {};
        return;
    }
    for (var k in this._cache) {
        if (this._cache.hasOwnProperty(k) && k.indexOf(prefix) === 0) {
            delete this._cache[k];
        }
    }
};

XtreamAPI.prototype.getUrl = function(action, params) {
    action = action || '';
    params = params || {};

    var url = this.server + '/player_api.php?username=' + encodeURIComponent(this.username) + '&password=' + encodeURIComponent(this.password);
    if (action) {
        url += '&action=' + action;
    }
    for (var key in params) {
        if (params.hasOwnProperty(key)) {
            var val = params[key];
            if (val !== undefined && val !== null && val !== '') {
                url += '&' + key + '=' + encodeURIComponent(val);
            }
        }
    }

    if (this.useProxy) {
        return '/proxy?url=' + encodeURIComponent(url);
    }
    return url;
};

XtreamAPI.prototype.getStreamUrl = function(streamId, type, extension) {
    type = type || 'live';
    extension = extension || (type === 'live' ? 'm3u8' : 'mp4');

    if (type === 'live') {
        return this.server + '/live/' + this.username + '/' + this.password + '/' + streamId + '.' + extension;
    } else if (type === 'movie' || type === 'vod') {
        return this.server + '/movie/' + this.username + '/' + this.password + '/' + streamId + '.' + extension;
    } else if (type === 'series') {
        return this.server + '/series/' + this.username + '/' + this.password + '/' + streamId + '.' + extension;
    }
    return '';
};

XtreamAPI.prototype.request = function(url, cacheKey, ttlMs) {
    var self = this;

    if (cacheKey && ttlMs) {
        var cached = this._cache[cacheKey];
        if (cached && (Date.now() - cached.ts) < ttlMs) {
            return Promise.resolve(cached.data);
        }
    }

    return new Promise(function(resolve, reject) {
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.timeout = 45000;
        xhr.onload = function() {
            if (xhr.status >= 200 && xhr.status < 300) {
                try {
                    var data = JSON.parse(xhr.responseText);
                    if (cacheKey && ttlMs) {
                        self._cache[cacheKey] = { data: data, ts: Date.now() };
                    }
                    resolve(data);
                } catch (err) {
                    reject(new Error('Respuesta del servidor no es JSON válido'));
                }
            } else if (xhr.status === 404 && url.indexOf('/proxy?url=') !== -1) {
                var directUrl = decodeURIComponent(url.split('/proxy?url=')[1]);
                console.warn('[API] Proxy 404, reintentando directo:', directUrl);
                self.useProxy = false;
                self.request(directUrl, cacheKey, ttlMs).then(resolve).catch(reject);
            } else {
                reject(new Error('HTTP Error ' + xhr.status));
            }
        };
        xhr.onerror = function() {
            if (url.indexOf('/proxy?url=') !== -1) {
                var directUrl = decodeURIComponent(url.split('/proxy?url=')[1]);
                console.warn('[API] Error de proxy, reintentando directo:', directUrl);
                self.useProxy = false;
                self.request(directUrl, cacheKey, ttlMs).then(resolve).catch(reject);
            } else {
                reject(new Error('Error de red al conectar'));
            }
        };
        xhr.ontimeout = function() {
            reject(new Error('Tiempo de espera agotado'));
        };
        xhr.send();
    });
};

XtreamAPI.prototype.authenticate = function() {
    var self = this;
    var url = this.getUrl();
    return this.request(url)
        .then(function(data) {
            if (data && data.user_info && data.user_info.auth == 1) {
                self.userInfo = data.user_info;
                self.serverInfo = data.server_info;
                return { success: true, data: data };
            } else {
                return {
                    success: false,
                    error: (data && data.user_info && data.user_info.message) ? data.user_info.message : 'Usuario o contraseña inválidos'
                };
            }
        })
        .catch(function(err) {
            return {
                success: false,
                error: 'Error de conexión: ' + err.message + '. Verifica el host y credenciales.'
            };
        });
};

XtreamAPI.prototype.getLiveCategories = function() {
    return this.request(this.getUrl('get_live_categories'), 'live_cats', 5 * 60 * 1000);
};

XtreamAPI.prototype.getLiveStreams = function(categoryId) {
    var params = categoryId ? { category_id: categoryId } : {};
    var key = 'live_streams_' + (categoryId || 'all');
    return this.request(this.getUrl('get_live_streams', params), key, 5 * 60 * 1000);
};

XtreamAPI.prototype.getVodCategories = function() {
    return this.request(this.getUrl('get_vod_categories'), 'vod_cats', 5 * 60 * 1000);
};

XtreamAPI.prototype.getVodStreams = function(categoryId) {
    var params = categoryId ? { category_id: categoryId } : {};
    var key = 'vod_streams_' + (categoryId || 'all');
    return this.request(this.getUrl('get_vod_streams', params), key, 5 * 60 * 1000);
};

XtreamAPI.prototype.getVodInfo = function(vodId) {
    return this.request(this.getUrl('get_vod_info', { vod_id: vodId }), 'vod_info_' + vodId, 30 * 60 * 1000);
};

XtreamAPI.prototype.getSeriesCategories = function() {
    return this.request(this.getUrl('get_series_categories'), 'series_cats', 5 * 60 * 1000);
};

XtreamAPI.prototype.getSeries = function(categoryId) {
    var params = categoryId ? { category_id: categoryId } : {};
    var key = 'series_' + (categoryId || 'all');
    return this.request(this.getUrl('get_series', params), key, 5 * 60 * 1000);
};

XtreamAPI.prototype.getSeriesInfo = function(seriesId) {
    return this.request(this.getUrl('get_series_info', { series_id: seriesId }), 'series_info_' + seriesId, 30 * 60 * 1000);
};

/* ==========================================================
   EPG (GUÍA DE PROGRAMACIÓN EN VIVO) & UTILIDADES
   ========================================================== */
XtreamAPI.prototype.decodeBase64 = function(str) {
    if (!str) return '';
    try {
        return decodeURIComponent(escape(atob(str)));
    } catch (e) {
        try {
            return atob(str);
        } catch (e2) {
            return str;
        }
    }
};

XtreamAPI.prototype.calcProgress = function(startTs, endTs) {
    var now = Date.now() / 1000;
    var start = parseInt(startTs, 10) || 0;
    var end = parseInt(endTs, 10) || 0;
    var total = end - start;
    if (total <= 0) return 0;
    var pct = Math.round(((now - start) / total) * 100);
    if (pct < 0) return 0;
    if (pct > 100) return 100;
    return pct;
};

XtreamAPI.prototype.formatClock = function(dateObj) {
    if (!dateObj || isNaN(dateObj.getTime())) return '';
    var hh = String(dateObj.getHours());
    var mm = String(dateObj.getMinutes());
    if (hh.length < 2) hh = '0' + hh;
    if (mm.length < 2) mm = '0' + mm;
    return hh + ':' + mm;
};

XtreamAPI.prototype.getShortEpg = function(streamId, limit) {
    var self = this;
    limit = limit || 6;
    if (!streamId) return Promise.resolve([]);

    return this.request(
        this.getUrl('get_short_epg', { stream_id: streamId, limit: limit }),
        'epg_' + streamId,
        2 * 60 * 1000
    ).then(function(raw) {
        var list = (raw && raw.epg_listings) ? raw.epg_listings : [];
        return list.map(function(e) {
            var startTs = parseInt(e.start_timestamp, 10) || 0;
            var endTs = parseInt(e.stop_timestamp, 10) || 0;
            var startDate = new Date(startTs * 1000);
            var endDate = new Date(endTs * 1000);
            return {
                title: self.decodeBase64(e.title),
                desc: self.decodeBase64(e.description),
                start: startDate,
                end: endDate,
                startStr: self.formatClock(startDate),
                endStr: self.formatClock(endDate),
                progress: self.calcProgress(startTs, endTs)
            };
        });
    });
};

XtreamAPI.prototype.formatExpiry = function() {
    if (!this.userInfo || !this.userInfo.exp_date) return 'Sin vencimiento';
    var ts = parseInt(this.userInfo.exp_date, 10);
    if (!ts || isNaN(ts)) return 'Sin vencimiento';
    var d = new Date(ts * 1000);
    var dd = d.getDate();
    var mm = d.getMonth() + 1;
    var yyyy = d.getFullYear();
    return (dd < 10 ? '0' + dd : dd) + '/' + (mm < 10 ? '0' + mm : mm) + '/' + yyyy;
};

XtreamAPI.prototype.searchAll = function(query, filterType) {
    var q = (query || '').toLowerCase().trim();
    if (!q) return Promise.resolve({ live: [], vod: [], series: [] });

    var needLive = (!filterType || filterType === 'all' || filterType === 'live');
    var needVod = (!filterType || filterType === 'all' || filterType === 'vod');
    var needSeries = (!filterType || filterType === 'all' || filterType === 'series');

    var pLive = needLive ? this.getLiveStreams().catch(function() { return []; }) : Promise.resolve([]);
    var pVod = needVod ? this.getVodStreams().catch(function() { return []; }) : Promise.resolve([]);
    var pSeries = needSeries ? this.getSeries().catch(function() { return []; }) : Promise.resolve([]);

    return Promise.all([pLive, pVod, pSeries]).then(function(res) {
        var filterMatch = function(list) {
            var out = [];
            for (var i = 0; i < (list ? list.length : 0); i++) {
                var item = list[i];
                var name = (item.name || item.title || '').toLowerCase();
                if (name.indexOf(q) !== -1) {
                    out.push(item);
                    if (out.length >= 30) break;
                }
            }
            return out;
        };

        return {
            live: filterMatch(res[0]),
            vod: filterMatch(res[1]),
            series: filterMatch(res[2])
        };
    });
};

window.api = new XtreamAPI();
