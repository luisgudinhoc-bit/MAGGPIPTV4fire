package com.magg.iptv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.SurfaceView;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {

    private static final String USER_AGENT = "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV)";

    private SurfaceView surfaceView;
    private WebView webView;
    private LocalAssetServer assetServer;
    private ExoPlayer exoPlayer;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private volatile boolean isPlayerActive = false;
    private volatile boolean currentIsLive = false;
    private long pendingResumeMs = 0;
    private boolean resumeApplied = false;

    private final List<TrackGroup> audioTrackGroups = new ArrayList<>();
    private final List<Integer> audioTrackIndices = new ArrayList<>();
    private final List<TrackGroup> textTrackGroups = new ArrayList<>();
    private final List<Integer> textTrackIndices = new ArrayList<>();

    private final Runnable progressTicker = new Runnable() {
        @Override
        public void run() {
            if (exoPlayer != null && isPlayerActive) {
                long pos = Math.max(0, exoPlayer.getCurrentPosition());
                long dur = exoPlayer.getDuration();
                if (dur == C.TIME_UNSET || dur < 0) dur = 0;
                emitPlayerEvent("time", pos, dur, "");
            }
            mainHandler.postDelayed(this, 500);
        }
    };

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_FULLSCREEN);
        setContentView(R.layout.activity_main);
        applyFullscreen();

        surfaceView = findViewById(R.id.exo_surface);
        surfaceView.setVisibility(View.INVISIBLE);

        webView = findViewById(R.id.web_view);
        webView.setBackgroundColor(Color.TRANSPARENT);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setInitialScale(0);

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setTextZoom(100);
        ws.setCacheMode(WebSettings.LOAD_NO_CACHE);
        ws.setUserAgentString(USER_AGENT);

        webView.addJavascriptInterface(new AndroidPlayerBridge(), "AndroidPlayer");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (view != null) {
                    view.evaluateJavascript("if(window.__fitAndroidScreen)window.__fitAndroidScreen();", null);
                }
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                return true;
            }
        });

        DisplayMetrics dm = new DisplayMetrics();
        getWindowManager().getDefaultDisplay().getRealMetrics(dm);
        double dpWidth = dm.widthPixels / (double) Math.max(1.0f, dm.density);
        double viewportScale = dpWidth / 1920.0;

        assetServer = new LocalAssetServer(getAssets(), viewportScale);
        try {
            assetServer.start();
        } catch (Exception e) {
            e.printStackTrace();
        }

        webView.loadUrl("http://127.0.0.1:" + LocalAssetServer.PORT + "/index.html");
        webView.requestFocus();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyFullscreen();
        }
    }

    private void applyFullscreen() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    private void ensurePlayer() {
        if (exoPlayer != null) return;

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setUserAgent(USER_AGENT)
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(8000)
                .setReadTimeoutMs(15000);

        exoPlayer = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(this).setDataSourceFactory(httpFactory))
                .build();

        exoPlayer.setVideoSurfaceView(surfaceView);
        exoPlayer.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_BUFFERING) {
                    emitPlayerEvent("bufferingStart", 0, 0, "");
                } else if (playbackState == Player.STATE_READY) {
                    if (!resumeApplied && pendingResumeMs > 5000) {
                        resumeApplied = true;
                        exoPlayer.seekTo(pendingResumeMs);
                    }
                    long dur = exoPlayer.getDuration();
                    if (dur == C.TIME_UNSET || dur < 0) dur = 0;
                    emitPlayerEvent("bufferingEnd", 0, 0, "");
                    emitPlayerEvent("ready", Math.max(0, exoPlayer.getCurrentPosition()), dur, "");
                } else if (playbackState == Player.STATE_ENDED) {
                    emitPlayerEvent("ended", 0, 0, "");
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                emitPlayerEvent(isPlaying ? "playing" : "paused", 0, 0, "");
            }

            @Override
            public void onVideoSizeChanged(VideoSize videoSize) {
                if (videoSize.width <= 0 || videoSize.height <= 0 || surfaceView == null) return;
                View parent = (View) surfaceView.getParent();
                if (parent == null) return;
                int cw = parent.getWidth();
                int ch = parent.getHeight();
                if (cw <= 0 || ch <= 0) return;
                float videoAspect = (videoSize.width * videoSize.pixelWidthHeightRatio) / (float) videoSize.height;
                float viewAspect = cw / (float) ch;
                int targetW = cw;
                int targetH = ch;
                if (videoAspect > viewAspect) {
                    targetH = Math.round(cw / videoAspect);
                } else {
                    targetW = Math.round(ch * videoAspect);
                }
                FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(targetW, targetH, Gravity.CENTER);
                surfaceView.setLayoutParams(lp);
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                String msg = error.getMessage() != null ? error.getMessage() : "Playback error";
                emitPlayerEvent("error", 0, 0, msg);
            }
        });
    }

    private void emitPlayerEvent(String type, long posMs, long durMs, String msg) {
        final String safeMsg = msg == null ? "" : msg.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ");
        final String js = "if(window.__androidPlayerEvent){window.__androidPlayerEvent('"
                + type + "'," + posMs + "," + durMs + ",'" + safeMsg + "');}";
        mainHandler.post(() -> {
            if (webView != null) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    private void dispatchJsKey(int keyCode) {
        final String js = "if(window.nav&&window.nav.handleKeyDown){"
                + "window.nav.handleKeyDown({keyCode:" + keyCode + ",which:" + keyCode
                + ",preventDefault:function(){},stopPropagation:function(){}});}";
        mainHandler.post(() -> {
            if (webView != null) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int action = event.getAction();
        int keyCode = event.getKeyCode();

        // Map Fire TV / Android TV remote keys cleanly
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (action == KeyEvent.ACTION_DOWN) {
                dispatchJsKey(10009);
            }
            return true;
        }

        if (action == KeyEvent.ACTION_DOWN) {
            switch (keyCode) {
                case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                    dispatchJsKey(10252);
                    return true;
                case KeyEvent.KEYCODE_MEDIA_PLAY:
                    dispatchJsKey(415);
                    return true;
                case KeyEvent.KEYCODE_MEDIA_PAUSE:
                    dispatchJsKey(19);
                    return true;
                case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                    dispatchJsKey(417);
                    return true;
                case KeyEvent.KEYCODE_MEDIA_REWIND:
                    dispatchJsKey(412);
                    return true;
                case KeyEvent.KEYCODE_CHANNEL_UP:
                    dispatchJsKey(427);
                    return true;
                case KeyEvent.KEYCODE_CHANNEL_DOWN:
                    dispatchJsKey(428);
                    return true;
                case KeyEvent.KEYCODE_MENU:
                case KeyEvent.KEYCODE_INFO:
                    dispatchJsKey(406);
                    return true;
            }

            // Inside fullscreen player, intercept D-pad & Enter directly for 1:1 Netflix/Totalplay UX
            if (isPlayerActive) {
                switch (keyCode) {
                    case KeyEvent.KEYCODE_DPAD_LEFT:
                        dispatchJsKey(37);
                        return true;
                    case KeyEvent.KEYCODE_DPAD_UP:
                        dispatchJsKey(38);
                        return true;
                    case KeyEvent.KEYCODE_DPAD_RIGHT:
                        dispatchJsKey(39);
                        return true;
                    case KeyEvent.KEYCODE_DPAD_DOWN:
                        dispatchJsKey(40);
                        return true;
                    case KeyEvent.KEYCODE_DPAD_CENTER:
                    case KeyEvent.KEYCODE_ENTER:
                        dispatchJsKey(13);
                        return true;
                }
            }
        }

        return super.dispatchKeyEvent(event);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (exoPlayer != null) {
            exoPlayer.pause();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (exoPlayer != null && currentIsLive) {
            exoPlayer.stop();
        }
    }

    @Override
    protected void onDestroy() {
        mainHandler.removeCallbacks(progressTicker);
        if (exoPlayer != null) {
            exoPlayer.release();
            exoPlayer = null;
        }
        if (assetServer != null) {
            assetServer.stop();
        }
        super.onDestroy();
    }

    public class AndroidPlayerBridge {

        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void setPlayerActive(final boolean active) {
            isPlayerActive = active;
            mainHandler.post(() -> {
                if (!active && surfaceView != null) {
                    surfaceView.setVisibility(View.INVISIBLE);
                }
            });
        }

        @JavascriptInterface
        public void openAndPlay(final String url, final long resumeMs, final boolean isLive) {
            currentIsLive = isLive;
            isPlayerActive = true;
            pendingResumeMs = resumeMs;
            resumeApplied = false;

            mainHandler.post(() -> {
                ensurePlayer();
                surfaceView.setVisibility(View.VISIBLE);

                MediaItem.Builder builder = new MediaItem.Builder().setUri(Uri.parse(url));
                if (url.toLowerCase().contains(".m3u8")) {
                    builder.setMimeType(MimeTypes.APPLICATION_M3U8);
                }

                exoPlayer.setMediaItem(builder.build());
                exoPlayer.prepare();
                exoPlayer.setPlayWhenReady(true);

                mainHandler.removeCallbacks(progressTicker);
                mainHandler.postDelayed(progressTicker, 500);
            });
        }

        @JavascriptInterface
        public void pause() {
            mainHandler.post(() -> {
                if (exoPlayer != null) exoPlayer.pause();
            });
        }

        @JavascriptInterface
        public void resume() {
            mainHandler.post(() -> {
                if (exoPlayer != null) exoPlayer.play();
            });
        }

        @JavascriptInterface
        public void seekTo(final long ms) {
            mainHandler.post(() -> {
                if (exoPlayer != null) exoPlayer.seekTo(Math.max(0, ms));
            });
        }

        @JavascriptInterface
        public void stop() {
            isPlayerActive = false;
            currentIsLive = false;
            mainHandler.post(() -> {
                mainHandler.removeCallbacks(progressTicker);
                if (exoPlayer != null) {
                    exoPlayer.stop();
                    exoPlayer.clearMediaItems();
                }
                if (surfaceView != null) {
                    surfaceView.setVisibility(View.INVISIBLE);
                }
            });
        }

        @JavascriptInterface
        public boolean isPlaying() {
            return exoPlayer != null && exoPlayer.isPlaying();
        }

        @JavascriptInterface
        public String getTracksJson() {
            final JSONArray arr = new JSONArray();
            final Object lock = new Object();
            mainHandler.post(() -> {
                try {
                    audioTrackGroups.clear();
                    audioTrackIndices.clear();
                    textTrackGroups.clear();
                    textTrackIndices.clear();

                    if (exoPlayer != null) {
                        Tracks tracks = exoPlayer.getCurrentTracks();
                        for (Tracks.Group grp : tracks.getGroups()) {
                            int type = grp.getType();
                            if (type != C.TRACK_TYPE_AUDIO && type != C.TRACK_TYPE_TEXT) continue;
                            TrackGroup mediaGroup = grp.getMediaTrackGroup();
                            for (int i = 0; i < grp.length; i++) {
                                if (!grp.isTrackSupported(i)) continue;
                                Format fmt = grp.getTrackFormat(i);
                                String lang = fmt.language != null ? fmt.language : "";
                                String label = fmt.label != null ? fmt.label : (lang.isEmpty() ? ("Pista " + (i + 1)) : lang.toUpperCase());
                                JSONObject obj = new JSONObject();
                                if (type == C.TRACK_TYPE_AUDIO) {
                                    int idx = audioTrackGroups.size();
                                    audioTrackGroups.add(mediaGroup);
                                    audioTrackIndices.add(i);
                                    obj.put("type", "audio");
                                    obj.put("index", idx);
                                    obj.put("label", label + (grp.isTrackSelected(i) ? " ✓" : ""));
                                } else {
                                    int idx = textTrackGroups.size();
                                    textTrackGroups.add(mediaGroup);
                                    textTrackIndices.add(i);
                                    obj.put("type", "subtitles");
                                    obj.put("index", idx);
                                    obj.put("label", label + (grp.isTrackSelected(i) ? " ✓" : ""));
                                }
                                arr.put(obj);
                            }
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    synchronized (lock) { lock.notifyAll(); }
                }
            });
            synchronized (lock) {
                try { lock.wait(1000); } catch (InterruptedException ignored) {}
            }
            return arr.toString();
        }

        @JavascriptInterface
        public void selectTrack(final String type, final int index) {
            mainHandler.post(() -> {
                if (exoPlayer == null) return;
                if ("audio".equals(type) && index >= 0 && index < audioTrackGroups.size()) {
                    TrackSelectionOverride ov = new TrackSelectionOverride(audioTrackGroups.get(index), audioTrackIndices.get(index));
                    exoPlayer.setTrackSelectionParameters(
                            exoPlayer.getTrackSelectionParameters().buildUpon().setOverrideForType(ov).build()
                    );
                } else if ("subtitles".equals(type)) {
                    if (index < 0) {
                        exoPlayer.setTrackSelectionParameters(
                                exoPlayer.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
                        );
                    } else if (index < textTrackGroups.size()) {
                        TrackSelectionOverride ov = new TrackSelectionOverride(textTrackGroups.get(index), textTrackIndices.get(index));
                        exoPlayer.setTrackSelectionParameters(
                                exoPlayer.getTrackSelectionParameters().buildUpon()
                                        .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                                        .setOverrideForType(ov).build()
                        );
                    }
                }
            });
        }

        @JavascriptInterface
        public void exitApp() {
            mainHandler.post(() -> finish());
        }
    }
}
