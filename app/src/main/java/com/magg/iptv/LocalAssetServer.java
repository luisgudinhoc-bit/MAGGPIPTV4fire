package com.magg.iptv;

import android.content.res.AssetManager;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

public class LocalAssetServer {
    public static final int PORT = 48420;
    private static final String USER_AGENT = "Mozilla/5.0 (SmartHub; SMART-TV; U; Linux/SmartTV)";
    private static final Pattern M3U8_URI_PATTERN = Pattern.compile("URI=\"([^\"]+)\"");

    private final AssetManager assets;
    private final double viewportScale;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private volatile boolean running = false;
    private ServerSocket serverSocket;

    public LocalAssetServer(AssetManager assets) {
        this(assets, 0.5);
    }

    public LocalAssetServer(AssetManager assets, double viewportScale) {
        this.assets = assets;
        this.viewportScale = (viewportScale > 0.05 && viewportScale <= 4.0) ? viewportScale : 0.5;
    }

    public void start() throws IOException {
        if (running) return;
        serverSocket = new ServerSocket();
        serverSocket.setReuseAddress(true);
        serverSocket.bind(new java.net.InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT), 50);
        running = true;

        Thread acceptThread = new Thread(() -> {
            while (running) {
                try {
                    Socket client = serverSocket.accept();
                    pool.execute(() -> handleClient(client));
                } catch (IOException e) {
                    if (running) e.printStackTrace();
                }
            }
        }, "LocalAssetServer-Accept");
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    public void stop() {
        running = false;
        if (serverSocket != null) {
            try { serverSocket.close(); } catch (IOException ignored) {}
        }
        pool.shutdownNow();
    }

    private void handleClient(Socket client) {
        try (Socket s = client) {
            s.setSoTimeout(20000);
            BufferedInputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = new BufferedOutputStream(s.getOutputStream());

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;

            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase();
            String rawTarget = parts[1];

            Map<String, String> headers = new HashMap<>();
            String hLine;
            while ((hLine = readLine(in)) != null && !hLine.isEmpty()) {
                int idx = hLine.indexOf(':');
                if (idx > 0) {
                    headers.put(hLine.substring(0, idx).trim().toLowerCase(), hLine.substring(idx + 1).trim());
                }
            }

            if ("OPTIONS".equals(method)) {
                sendBytes(out, 204, "No Content", "text/plain", new byte[0], true);
                return;
            }

            String path = rawTarget;
            String queryStr = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                path = rawTarget.substring(0, qIdx);
                queryStr = rawTarget.substring(qIdx + 1);
            }

            if ("/proxy".equals(path)) {
                handleProxy(out, queryStr, headers.get("range"));
                return;
            }

            if ("/".equals(path) || path.isEmpty()) {
                path = "/index.html";
            }
            String assetPath = "web" + path;
            serveAsset(out, assetPath);

        } catch (Exception ignored) {
        }
    }

    private void serveAsset(OutputStream out, String assetPath) throws IOException {
        try (InputStream is = assets.open(assetPath)) {
            byte[] data = readAllBytes(is);
            if ("web/index.html".equals(assetPath)) {
                String html = new String(data, StandardCharsets.UTF_8);
                String scaleStr = String.format(java.util.Locale.US, "%.4f", viewportScale);
                String metaReplacement = "<meta id=\"viewport-meta\" name=\"viewport\" content=\"width=1920, initial-scale="
                        + scaleStr + ", minimum-scale=" + scaleStr + ", maximum-scale=" + scaleStr + ", user-scalable=no\">";
                html = html.replaceFirst("<meta[^>]*name=\"viewport\"[^>]*>", metaReplacement);
                data = html.getBytes(StandardCharsets.UTF_8);
            }
            sendBytes(out, 200, "OK", guessMime(assetPath), data, true);
        } catch (IOException e) {
            byte[] notFound = "Not Found".getBytes(StandardCharsets.UTF_8);
            sendBytes(out, 404, "Not Found", "text/plain; charset=utf-8", notFound, true);
        }
    }

    private void handleProxy(OutputStream out, String queryStr, String rangeHeader) throws IOException {
        String targetUrl = getQueryParam(queryStr, "url");
        if (targetUrl == null || targetUrl.isEmpty()) {
            sendBytes(out, 400, "Bad Request", "text/plain", "Missing url".getBytes(StandardCharsets.UTF_8), true);
            return;
        }

        HttpURLConnection conn = null;
        try {
            String currentUrl = targetUrl;
            for (int hop = 0; hop < 5; hop++) {
                URL u = new URL(currentUrl);
                conn = (HttpURLConnection) u.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("User-Agent", USER_AGENT);
                conn.setRequestProperty("Accept-Encoding", "gzip");
                if (rangeHeader != null && !rangeHeader.isEmpty()) {
                    conn.setRequestProperty("Range", rangeHeader);
                }

                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_SEE_OTHER
                        || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) break;
                    currentUrl = new URL(u, loc).toString();
                    continue;
                }
                break;
            }

            if (conn == null) {
                sendBytes(out, 502, "Bad Gateway", "text/plain", "Upstream error".getBytes(StandardCharsets.UTF_8), true);
                return;
            }

            int status = conn.getResponseCode();
            String finalUrl = conn.getURL() != null ? conn.getURL().toString() : targetUrl;
            String contentType = conn.getContentType();
            if (contentType == null) contentType = "application/octet-stream";
            String ctLower = contentType.toLowerCase();
            String contentEncoding = conn.getContentEncoding();

            InputStream rawIn = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (rawIn == null) {
                sendBytes(out, status, "OK", contentType, new byte[0], true);
                return;
            }

            InputStream bodyIn = (contentEncoding != null && contentEncoding.toLowerCase().contains("gzip"))
                    ? new GZIPInputStream(rawIn)
                    : rawIn;

            boolean isM3u8 = finalUrl.toLowerCase().contains(".m3u8")
                    || targetUrl.toLowerCase().contains(".m3u8")
                    || ctLower.contains("mpegurl");

            if (isM3u8) {
                byte[] playlist = readAllBytes(bodyIn);
                byte[] rewritten = rewriteM3u8(playlist, finalUrl);
                sendBytes(out, status, "OK", "application/vnd.apple.mpegurl", rewritten, true);
                return;
            }

            boolean isApiOrText = targetUrl.toLowerCase().contains("player_api.php")
                    || ctLower.contains("json")
                    || ctLower.contains("text/")
                    || ctLower.contains("xml");

            if (isApiOrText) {
                byte[] body = readAllBytes(bodyIn);
                sendBytes(out, status, "OK", contentType, body, true);
                return;
            }

            // Stream binary media / images
            String contentRange = conn.getHeaderField("Content-Range");
            String acceptRanges = conn.getHeaderField("Accept-Ranges");
            long contentLength = conn.getContentLengthLong();
            boolean hasGzip = (contentEncoding != null && contentEncoding.toLowerCase().contains("gzip"));

            StringBuilder sb = new StringBuilder();
            sb.append("HTTP/1.1 ").append(status).append(" OK\r\n");
            sb.append("Content-Type: ").append(contentType).append("\r\n");
            if (!hasGzip && contentLength >= 0) {
                sb.append("Content-Length: ").append(contentLength).append("\r\n");
            }
            if (contentRange != null) sb.append("Content-Range: ").append(contentRange).append("\r\n");
            if (acceptRanges != null) sb.append("Accept-Ranges: ").append(acceptRanges).append("\r\n");
            sb.append("Access-Control-Allow-Origin: *\r\n");
            sb.append("Connection: close\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));

            byte[] buf = new byte[32768];
            int n;
            while ((n = bodyIn.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            out.flush();
        } catch (Exception e) {
            byte[] err = String.valueOf(e.getMessage()).getBytes(StandardCharsets.UTF_8);
            try { sendBytes(out, 502, "Bad Gateway", "text/plain; charset=utf-8", err, true); } catch (IOException ignored) {}
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private byte[] rewriteM3u8(byte[] data, String finalUrl) {
        String text = new String(data, StandardCharsets.UTF_8);
        String[] lines = text.split("\\r?\\n");
        StringBuilder out = new StringBuilder();
        URL baseUrl;
        try {
            baseUrl = new URL(finalUrl);
        } catch (Exception e) {
            return data;
        }

        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                out.append("\n");
                continue;
            }
            if (trimmed.startsWith("#")) {
                if (line.contains("URI=\"")) {
                    Matcher m = M3U8_URI_PATTERN.matcher(line);
                    StringBuffer sb = new StringBuffer();
                    while (m.find()) {
                        try {
                            String abs = new URL(baseUrl, m.group(1)).toString();
                            String repl = "URI=\"/proxy?url=" + URLEncoder.encode(abs, "UTF-8") + "\"";
                            m.appendReplacement(sb, Matcher.quoteReplacement(repl));
                        } catch (Exception ex) {
                            m.appendReplacement(sb, Matcher.quoteReplacement(m.group(0)));
                        }
                    }
                    m.appendTail(sb);
                    out.append(sb).append("\n");
                } else {
                    out.append(line).append("\n");
                }
            } else {
                try {
                    String abs = new URL(baseUrl, trimmed).toString();
                    out.append("/proxy?url=").append(URLEncoder.encode(abs, "UTF-8")).append("\n");
                } catch (Exception ex) {
                    out.append(line).append("\n");
                }
            }
        }
        return out.toString().getBytes(StandardCharsets.UTF_8);
    }

    private void sendBytes(OutputStream out, int code, String reason, String contentType, byte[] data, boolean noCache) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(code).append(" ").append(reason).append("\r\n");
        sb.append("Content-Type: ").append(contentType).append("\r\n");
        sb.append("Content-Length: ").append(data.length).append("\r\n");
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n");
        sb.append("Access-Control-Allow-Headers: *\r\n");
        if (noCache) {
            sb.append("Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n");
        }
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
        if (data.length > 0) out.write(data);
        out.flush();
    }

    private static String getQueryParam(String query, String key) {
        if (query == null || query.isEmpty()) return null;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0 && key.equals(pair.substring(0, eq))) {
                try {
                    return URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                } catch (Exception e) {
                    return pair.substring(eq + 1);
                }
            }
        }
        return null;
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
        }
        if (b == -1 && buf.size() == 0) return null;
        return buf.toString("ISO-8859-1");
    }

    private static byte[] readAllBytes(InputStream is) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) != -1) {
            bos.write(buf, 0, n);
        }
        return bos.toByteArray();
    }

    private static String guessMime(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".json")) return "application/json; charset=utf-8";
        return "application/octet-stream";
    }
}
