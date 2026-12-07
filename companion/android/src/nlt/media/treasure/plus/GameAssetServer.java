package nlt.media.treasure.plus;

import android.content.res.AssetManager;
import android.net.Uri;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/** Serves https://game.local/... from the installed game's APK (assets/...) and our own assets. */
final class GameAssetServer {
    static final String HOST = "game.local";
    static final String START_URL = "https://" + HOST + "/index.html";

    private static final String TAG = "NadiaPlus";
    private static final String COMPANION_PREFIX = "__companion__/";
    private static final String INJECT = "<script src=\"/__companion__/companion.js\"></script>";
    private static final Pattern MAIN_JS = Pattern.compile("<script[^>]*src=\"js/main\\.js\"[^>]*></script>");
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)");
    private static final long MEDIA_CACHE_MAX = 600L * 1024 * 1024;
    private static final Map<String, String> MIME = new HashMap<>();

    static {
        String[][] m = {
            {"html", "text/html"}, {"htm", "text/html"}, {"js", "application/javascript"},
            {"json", "application/json"}, {"css", "text/css"}, {"txt", "text/plain"},
            {"png", "image/png"}, {"jpg", "image/jpeg"}, {"jpeg", "image/jpeg"}, {"gif", "image/gif"},
            {"webp", "image/webp"}, {"svg", "image/svg+xml"}, {"ico", "image/x-icon"},
            {"m4a", "audio/mp4"}, {"ogg", "audio/ogg"}, {"mp3", "audio/mpeg"}, {"wav", "audio/wav"},
            {"mp4", "video/mp4"}, {"webm", "video/webm"},
            {"ttf", "font/ttf"}, {"otf", "font/otf"}, {"woff", "font/woff"}, {"woff2", "font/woff2"},
        };
        for (String[] e : m) MIME.put(e[0], e[1]);
    }

    private final ZipFile zip;
    private final AssetManager ownAssets;
    private final File mediaDir;
    private final ConcurrentHashMap<String, Object> extractLocks = new ConcurrentHashMap<>();

    GameAssetServer(String gameApkPath, AssetManager ownAssets, File cacheDir) throws IOException {
        this.zip = new ZipFile(gameApkPath);
        this.ownAssets = ownAssets;
        this.mediaDir = new File(cacheDir, "media");
        mediaDir.mkdirs();
        File[] stale = mediaDir.listFiles((dir, name) -> name.contains(".tmp"));
        if (stale != null) for (File f : stale) f.delete();
    }

    void close() {
        try { zip.close(); } catch (IOException ignored) { }
    }

    /** Returns null for URLs that are not ours (WebView then handles them normally). */
    WebResourceResponse handle(WebResourceRequest request) {
        Uri url = request.getUrl();
        if (!HOST.equals(url.getHost())) return null;
        String path = url.getPath(); // already percent-decoded
        if (path == null || path.equals("/")) path = "/index.html";
        path = path.substring(1);
        if (path.contains("..")) return status(403, "Forbidden");
        try {
            if (path.startsWith(COMPANION_PREFIX)) return serveOwnAsset(path.substring(COMPANION_PREFIX.length()));
            ZipEntry entry = zip.getEntry("assets/" + path);
            if (entry == null || entry.isDirectory()) return status(404, "Not Found");
            if (path.equals("index.html")) return serveIndex(entry);
            String range = header(request, "Range");
            String mime = mimeOf(path);
            if (range != null || mime.startsWith("video/")) return serveRanged(entry, mime, range);
            return ok(mime, zip.getInputStream(entry));
        } catch (IOException e) {
            Log.w(TAG, "serve " + path + " failed", e);
            return status(500, "Internal Error");
        }
    }

    private WebResourceResponse serveOwnAsset(String name) {
        try {
            return ok(mimeOf(name), ownAssets.open("companion/" + name));
        } catch (IOException e) {
            return status(404, "Not Found");
        }
    }

    private WebResourceResponse serveIndex(ZipEntry entry) throws IOException {
        String html = new String(readAll(zip.getInputStream(entry)), StandardCharsets.UTF_8);
        Matcher m = MAIN_JS.matcher(html);
        if (m.find()) {
            html = html.substring(0, m.end()) + "\n        " + INJECT + html.substring(m.end());
        } else {
            int body = html.lastIndexOf("</body>");
            html = body < 0 ? html + INJECT : html.substring(0, body) + INJECT + html.substring(body);
        }
        byte[] bytes = html.getBytes(StandardCharsets.UTF_8);
        return ok("text/html", new ByteArrayInputStream(bytes));
    }

    /**
     * WebView's stream loader applies the request's Range itself: it skip()s to the first byte, sizes
     * the range from available() and sets Content-Length, but reads to EOF. So the stream starts at
     * byte 0 and ends after the last requested byte; we supply the status line and Content-Range.
     */
    private WebResourceResponse serveRanged(ZipEntry entry, String mime, String range) throws IOException {
        File file = extract(entry);
        long len = file.length();
        Map<String, String> h = baseHeaders();
        h.put("Accept-Ranges", "bytes");
        if (range == null) {
            return new WebResourceResponse(mime, null, 200, "OK", h, new SeekableFileStream(file, len));
        }
        Matcher m = RANGE.matcher(range.trim());
        if (!m.matches() || (m.group(1).isEmpty() && m.group(2).isEmpty())) return rangeNotSatisfiable(len);
        long start, end = len - 1;
        if (m.group(1).isEmpty()) {
            start = Math.max(0, len - Long.parseLong(m.group(2)));
        } else {
            start = Long.parseLong(m.group(1));
            if (!m.group(2).isEmpty()) end = Math.min(end, Long.parseLong(m.group(2)));
        }
        if (start >= len || start > end) return rangeNotSatisfiable(len);
        h.put("Content-Range", "bytes " + start + "-" + end + "/" + len);
        return new WebResourceResponse(mime, null, 206, "Partial Content", h, new SeekableFileStream(file, end + 1));
    }

    /** Extracts an entry once into cacheDir/media (atomic rename), with LRU eviction. */
    private File extract(ZipEntry entry) throws IOException {
        String key = sha1(entry.getName() + "|" + entry.getSize() + "|" + entry.getCrc());
        File target = new File(mediaDir, key);
        Object lock = extractLocks.computeIfAbsent(key, k -> new Object());
        synchronized (lock) {
            if (target.length() == entry.getSize() && target.isFile()) {
                target.setLastModified(System.currentTimeMillis());
                return target;
            }
            evict(entry.getSize());
            File tmp = new File(mediaDir, key + ".tmp" + Thread.currentThread().getId());
            try (InputStream in = zip.getInputStream(entry); OutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[64 * 1024];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            }
            if (!tmp.renameTo(target)) {
                tmp.delete();
                throw new IOException("rename failed for " + entry.getName());
            }
            return target;
        }
    }

    private synchronized void evict(long incoming) {
        File[] files = mediaDir.listFiles();
        if (files == null) return;
        long total = incoming;
        for (File f : files) total += f.length();
        if (total <= MEDIA_CACHE_MAX) return;
        Arrays.sort(files, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (File f : files) {
            if (total <= MEDIA_CACHE_MAX) break;
            if (f.getName().contains(".tmp")) continue;
            long size = f.length();
            if (f.delete()) total -= size;
        }
    }

    /** RandomAccessFile-backed stream over bytes [0, limit) whose skip() seeks. */
    private static final class SeekableFileStream extends InputStream {
        private final RandomAccessFile raf;
        private final long limit;

        SeekableFileStream(File file, long limit) throws IOException {
            this.raf = new RandomAccessFile(file, "r");
            this.limit = limit;
        }

        @Override public int read() throws IOException {
            return raf.getFilePointer() < limit ? raf.read() : -1;
        }

        @Override public int read(byte[] buf, int off, int len) throws IOException {
            long left = limit - raf.getFilePointer();
            if (left <= 0) return -1;
            return raf.read(buf, off, (int) Math.min(len, left));
        }

        @Override public long skip(long n) throws IOException {
            long pos = raf.getFilePointer();
            long to = Math.min(limit, pos + Math.max(0, n));
            raf.seek(to);
            return to - pos;
        }

        @Override public int available() throws IOException {
            return (int) Math.min(Integer.MAX_VALUE, limit - raf.getFilePointer());
        }

        @Override public void close() throws IOException { raf.close(); }
    }

    /** WebView derives Content-Length from the stream's available(), so it is not set here. */
    private static WebResourceResponse ok(String mime, InputStream data) {
        return new WebResourceResponse(mime, encodingOf(mime), 200, "OK", baseHeaders(), data);
    }

    private static WebResourceResponse rangeNotSatisfiable(long len) {
        Map<String, String> h = baseHeaders();
        h.put("Content-Range", "bytes */" + len);
        return new WebResourceResponse("text/plain", "UTF-8", 416, "Range Not Satisfiable", h,
                new ByteArrayInputStream(new byte[0]));
    }

    private static WebResourceResponse status(int code, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", code, reason, baseHeaders(),
                new ByteArrayInputStream(reason.getBytes(StandardCharsets.UTF_8)));
    }

    private static Map<String, String> baseHeaders() {
        Map<String, String> h = new HashMap<>();
        h.put("Access-Control-Allow-Origin", "*");
        h.put("Cache-Control", "no-cache");
        return h;
    }

    private static String header(WebResourceRequest request, String name) {
        for (Map.Entry<String, String> e : request.getRequestHeaders().entrySet()) {
            if (e.getKey().equalsIgnoreCase(name)) return e.getValue();
        }
        return null;
    }

    private static String mimeOf(String path) {
        int dot = path.lastIndexOf('.');
        String mime = dot < 0 ? null : MIME.get(path.substring(dot + 1).toLowerCase(Locale.ROOT));
        return mime != null ? mime : "application/octet-stream";
    }

    private static String encodingOf(String mime) {
        return mime.startsWith("text/") || mime.endsWith("javascript") || mime.endsWith("json") ? "UTF-8" : null;
    }

    private static byte[] readAll(InputStream in) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            for (int n; (n = s.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toByteArray();
        }
    }

    private static String sha1(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-1").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
