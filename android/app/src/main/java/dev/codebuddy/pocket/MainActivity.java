package dev.codebuddy.pocket;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * AgentDock 的 Android 原生壳。
 *
 * 设计要点：
 * - 静态资源：Vite 构建产物放在 assets/www 下，通过 http://appassets.androidplatform.net/ 虚拟域名
 *   用 shouldInterceptRequest 直接读 assets 提供，避免 file:// 下 ES Module 的 CORS 限制，
 *   并让 localStorage 拥有稳定的 origin（配对 token 存在这里）。
 * - 使用 http 而不是 https：M1 通过 ws:// 连接同一 Wi-Fi 的桌面节点，http 页面不会把局域网
 *   WebSocket 当成混合内容拦截；配合 manifest 的 usesCleartextTraffic 放行明文连接。
 * - 无第三方依赖（只用 android.* 框架 API），安装包只有几百 KB（不含字体和 JS 资源）。
 * - 返回键通过 window.__cbBack() 交给前端逐级关闭浮层；前端不处理时退回桌面（保留现场）。
 */
public class MainActivity extends Activity {

    private static final String TAG = "AgentDock";
    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "http://" + APP_HOST + "/index.html";
    private static final String UA_MARK = " AgentDockApp/";
    private static final int BG_COLOR = Color.parseColor("#0B0D0B");

    private WebView webView;
    /** 由 agentdock://pair 深链带进来的地址 + 配对码，等待前端取走。 */
    private volatile String pendingPairLink = null;
    private final AtomicBoolean updateDownloading = new AtomicBoolean(false);

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.setStatusBarColor(BG_COLOR);
        window.setNavigationBarColor(BG_COLOR);

        // 只有 debug 包允许 chrome://inspect 调试；release 包关闭，避免更新/配对桥被 adb 检查。
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView = new WebView(this);
        webView.setBackgroundColor(BG_COLOR);
        webView.setOverScrollMode(WebView.OVER_SCROLL_NEVER);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUserAgentString(settings.getUserAgentString() + UA_MARK + versionName());

        webView.setWebViewClient(new PocketWebViewClient());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                Log.d(TAG, message.message() + " @" + message.sourceId() + ":" + message.lineNumber());
                return true;
            }
        });

        setContentView(webView);

        webView.addJavascriptInterface(new PairBridge(), "__agentdockPair");
        webView.addJavascriptInterface(new UpdateBridge(), "__agentdockUpdater");
        handlePairIntent(getIntent());

        boolean restored = savedInstanceState != null && webView.restoreState(savedInstanceState) != null;
        if (!restored) {
            webView.loadUrl(START_URL);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handlePairIntent(intent);
        deliverPairLink();
    }

    private void handlePairIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri data = intent.getData();
        if (data == null || !"agentdock".equalsIgnoreCase(data.getScheme()) || !"pair".equalsIgnoreCase(data.getHost())) return;
        pendingPairLink = data.toString();
    }

    /** 前端已加载时主动推送深链；前端返回 true 表示已接收，可清掉待处理值。 */
    private void deliverPairLink() {
        final String link = pendingPairLink;
        if (webView == null || link == null) return;
        String js = "(function(){try{return !!(window.__agentdockPairLink && window.__agentdockPairLink("
                + JSONObject.quote(link) + "));}catch(e){return false;}})()";
        webView.evaluateJavascript(js, value -> {
            if ("true".equals(value) && link.equals(pendingPairLink)) pendingPairLink = null;
        });
    }

    private class PairBridge {
        @JavascriptInterface
        public String consumePairLink() {
            String link = pendingPairLink;
            pendingPairLink = null;
            return link == null ? "" : link;
        }
    }

    /* ------------------------------- 自动更新 ------------------------------- */

    private String versionName() {
        try {
            String name = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            return name == null ? "0.0" : name;
        } catch (Exception ignored) {
            return "0.0";
        }
    }

    private class UpdateBridge {
        @JavascriptInterface
        public String getVersionName() {
            return versionName();
        }

        @JavascriptInterface
        public boolean canInstallPackages() {
            return getPackageManager().canRequestPackageInstalls();
        }

        @JavascriptInterface
        public void requestInstallPermission() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName())));
                } catch (ActivityNotFoundException ignored) {
                    // 没有对应设置页时只保留前端提示。
                }
            });
        }

        @JavascriptInterface
        public void installApk(String url, String sha256, String token) {
            if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
            final String expected = sha256 == null ? "" : sha256;
            final String auth = token == null ? "" : token;
            if (!updateDownloading.compareAndSet(false, true)) {
                notifyUpdate("busy", "已有更新正在下载");
                return;
            }
            new Thread(() -> {
                try {
                    downloadAndInstall(url, expected, auth);
                } finally {
                    updateDownloading.set(false);
                }
            }, "agentdock-update").start();
        }
    }

    private void notifyUpdate(String status, String message) {
        final String js = "window.__agentdockUpdateStatus && window.__agentdockUpdateStatus("
                + JSONObject.quote(status) + "," + JSONObject.quote(message == null ? "" : message) + ")";
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(js, null);
        });
    }

    private void downloadAndInstall(String url, String expectedSha, String token) {
        File dir = new File(getCacheDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) {
            notifyUpdate("error", "无法创建更新目录");
            return;
        }
        File target = new File(dir, ApkProvider.APK_NAME);
        File temp = new File(dir, ApkProvider.APK_NAME + ".part");
        HttpURLConnection connection = null;
        try {
            notifyUpdate("downloading", "");
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(60_000);
            connection.setInstanceFollowRedirects(true);
            if (!token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + status);

            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream input = connection.getInputStream();
                 FileOutputStream output = new FileOutputStream(temp)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    output.write(buffer, 0, read);
                    digest.update(buffer, 0, read);
                }
            }
            String actual = hex(digest.digest());
            if (!expectedSha.isEmpty() && !actual.equalsIgnoreCase(expectedSha)) {
                throw new IOException("APK 校验失败");
            }
            if (target.exists() && !target.delete()) throw new IOException("无法替换旧更新包");
            if (!temp.renameTo(target)) throw new IOException("无法保存更新包");
            runOnUiThread(this::installDownloadedApk);
        } catch (Exception error) {
            Log.w(TAG, "自动更新失败", error);
            //noinspection ResultOfMethodCallIgnored
            temp.delete();
            notifyUpdate("error", error.getMessage() == null ? "下载失败" : error.getMessage());
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void installDownloadedApk() {
        File apk = new File(new File(getCacheDir(), "updates"), ApkProvider.APK_NAME);
        if (!verifyDownloadedApk(apk)) {
            //noinspection ResultOfMethodCallIgnored
            apk.delete();
            notifyUpdate("error", "更新包校验失败（包名或签名不一致）");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            notifyUpdate("permission", "请在系统设置里允许 AgentDock 安装未知应用，然后重新检查更新");
            try {
                startActivity(new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())));
            } catch (ActivityNotFoundException ignored) {
                // 没有对应设置页时只提示。
            }
            return;
        }
        Uri uri = new Uri.Builder()
                .scheme("content")
                .authority(getPackageName() + ".apk")
                .appendPath(ApkProvider.APK_NAME)
                .build();
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(intent);
            notifyUpdate("installing", "");
        } catch (ActivityNotFoundException error) {
            notifyUpdate("error", "系统没有可用的安装器");
        }
    }

    /** 安装前确认更新包就是本应用、且签名与已安装版本一致。 */
    private boolean verifyDownloadedApk(File file) {
        if (!file.isFile()) return false;
        PackageManager pm = getPackageManager();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo archive = pm.getPackageArchiveInfo(file.getAbsolutePath(), PackageManager.GET_SIGNING_CERTIFICATES);
                PackageInfo installed = pm.getPackageInfo(getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
                if (archive == null || !getPackageName().equals(archive.packageName)) return false;
                Signature[] archiveSigners = archive.signingInfo == null ? null : archive.signingInfo.getApkContentsSigners();
                Signature[] installedSigners = installed.signingInfo == null ? null : installed.signingInfo.getApkContentsSigners();
                return sameSignatures(archiveSigners, installedSigners);
            }
            PackageInfo archive = pm.getPackageArchiveInfo(file.getAbsolutePath(), PackageManager.GET_SIGNATURES);
            PackageInfo installed = pm.getPackageInfo(getPackageName(), PackageManager.GET_SIGNATURES);
            if (archive == null || !getPackageName().equals(archive.packageName)) return false;
            return sameSignatures(archive.signatures, installed.signatures);
        } catch (Exception error) {
            Log.w(TAG, "更新包校验失败", error);
            return false;
        }
    }

    private static boolean sameSignatures(Signature[] left, Signature[] right) {
        if (left == null || right == null || left.length == 0 || left.length != right.length) return false;
        for (int index = 0; index < left.length; index += 1) {
            if (!Arrays.equals(left[index].toByteArray(), right[index].toByteArray())) return false;
        }
        return true;
    }

    private static String hex(byte[] bytes) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) builder.append(String.format(Locale.ROOT, "%02x", value));
        return builder.toString();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{return !!(window.__cbBack && window.__cbBack());}catch(e){return false;}})()",
                value -> {
                    if (!"true".equals(value)) {
                        // 已处于首页最底层：退到后台而不是销毁，回来还能继续看当前会话。
                        moveTaskToBack(true);
                    }
                });
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.stopLoading();
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private class PocketWebViewClient extends WebViewClient {

        @Override
        public void onPageFinished(WebView view, String url) {
            // 页面（重新）加载完成后补投一次深链，避免推送发生在 JS 处理器注册之前而丢失。
            deliverPairLink();
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null || !"http".equals(uri.getScheme()) || !APP_HOST.equals(uri.getHost())) {
                return null;
            }
            String path = uri.getPath();
            if (path == null || path.isEmpty() || "/".equals(path)) {
                path = "/index.html";
            }
            if (path.contains("..") || path.contains("\\")) {
                return notFound();
            }
            String assetPath = "www" + path;
            try {
                InputStream stream = getAssets().open(assetPath, android.content.res.AssetManager.ACCESS_STREAMING);
                String mime = mimeOf(path);
                boolean textual = mime.startsWith("text/") || mime.contains("json") || mime.contains("svg") || mime.contains("javascript");
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", path.startsWith("/assets/")
                        ? "public, max-age=31536000, immutable"
                        : "no-cache");
                headers.put("X-Content-Type-Options", "nosniff");
                return new WebResourceResponse(mime, textual ? "utf-8" : null, 200, "OK", headers, stream);
            } catch (IOException e) {
                return notFound();
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null) {
                return false;
            }
            if ("http".equals(uri.getScheme()) && APP_HOST.equals(uri.getHost())) {
                return false;
            }
            // 外部链接（http/https）交给系统浏览器；其它 scheme 直接忽略。
            String scheme = uri.getScheme();
            if ("https".equals(scheme) || "http".equals(scheme)) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (ActivityNotFoundException ignored) {
                    // 没有可用浏览器时静默忽略。
                }
            }
            return true;
        }

        private WebResourceResponse notFound() {
            return new WebResourceResponse(
                    "text/plain",
                    "utf-8",
                    404,
                    "Not Found",
                    new HashMap<>(),
                    new ByteArrayInputStream("Not Found".getBytes(StandardCharsets.UTF_8)));
        }
    }

    private static String mimeOf(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".map")) return "application/json";
        if (lower.endsWith(".webmanifest")) return "application/manifest+json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".otf")) return "font/otf";
        if (lower.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }
}
