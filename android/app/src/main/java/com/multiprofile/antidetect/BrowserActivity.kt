package com.multiprofile.antidetect

import android.app.ActivityManager
import android.app.PendingIntent
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.text.InputType
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.webkit.CookieManager
import android.webkit.HttpAuthHandler
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.util.concurrent.Executor

/**
 * Full-screen isolated browser for a single profile.
 *
 * Declared with `android:process=":profilebrowser"` so it starts in a fresh
 * process where [ProfileLaunchStore.applyDataDirectorySuffix] can run before
 * any WebView exists. Closing the profile exports its cookies to the shared
 * session file and terminates the process, so the next launch starts clean
 * and can select a different profile's data directory.
 */
class BrowserActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var urlEdit: EditText
    private lateinit var progressBar: ProgressBar
    private lateinit var titleLabel: TextView
    private lateinit var backButton: Button
    private lateinit var forwardButton: Button
    private lateinit var desktopButton: Button

    private var profileId: String = "default"
    private var profileName: String = ""
    private var startUrl: String = "https://www.google.com"
    private var customUserAgent: String = ""
    private var spoofScript: String = ""
    private var desktopMode: Boolean = false
    private var documentStartInstalled: Boolean = false
    private var initialLoadDone: Boolean = false

    private var proxyHost: String = ""
    private var proxyPort: Int = 0
    private var proxyProtocol: String = "none"
    private var proxyUser: String = ""
    private var proxyPass: String = ""

    private val visitedDomains = mutableSetOf<String>()

    private inner class ProfileWebViewClient : WebViewClient() {

        override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
            super.onPageStarted(view, url, favicon)
            url?.let { current ->
                hostOf(current)?.let { host ->
                    visitedDomains.add(host)
                    ProfileLaunchStore.recordDomain(this@BrowserActivity, profileId, current)
                }
                if (!urlEdit.hasFocus()) {
                    urlEdit.setText(current)
                    urlEdit.setSelection(urlEdit.text?.length ?: 0)
                }
            }
            progressBar.visibility = View.VISIBLE
            progressBar.progress = 10
            // Fallback for WebViews without document-start script support:
            // inject as early as onPageStarted allows.
            if (!documentStartInstalled && spoofScript.isNotBlank()) {
                view?.evaluateJavascript(spoofScript, null)
            }
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            super.onPageFinished(view, url)
            progressBar.visibility = View.GONE
            url?.let { current ->
                if (!urlEdit.hasFocus()) {
                    urlEdit.setText(current)
                }
            }
            updateNavButtons()
        }

        override fun onReceivedError(
            view: WebView?,
            request: WebResourceRequest?,
            error: WebResourceError?,
        ) {
            super.onReceivedError(view, request, error)
            if (request?.isForMainFrame == true) {
                progressBar.visibility = View.GONE
            }
        }

        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val uri = request?.url ?: return false
            return when (uri.scheme?.lowercase()) {
                "http", "https", "about", "data", "blob" -> false
                else -> {
                    // External schemes (tel:, mailto:, intent:) leave the
                    // isolated browser instead of navigating inside it.
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (e: Exception) {
                        Log.w(TAG, "No handler for external scheme ${uri.scheme}", e)
                    }
                    true
                }
            }
        }

        /**
         * HTTP authentication challenges. When proxy credentials are
         * configured they are offered here (and used for the SOCKS/HTTP
         * proxy handshake paths); otherwise the challenge is cancelled
         * rather than surfacing credentials to arbitrary sites.
         */
        override fun onReceivedHttpAuthRequest(
            view: WebView?,
            handler: HttpAuthHandler?,
            host: String?,
            realm: String?,
        ) {
            if (proxyUser.isNotEmpty()) {
                handler?.proceed(proxyUser, proxyPass)
            } else {
                handler?.cancel()
            }
        }

        override fun onReceivedSslError(
            view: WebView?,
            handler: SslErrorHandler?,
            error: android.net.http.SslError?,
        ) {
            // Never silently proceed past certificate errors.
            handler?.cancel()
            if (error?.url != null) {
                visitedDomains.add(hostOf(error.url) ?: "")
            }
            Toast.makeText(this@BrowserActivity, "Blocked insecure (SSL) page", Toast.LENGTH_SHORT).show()
            progressBar.visibility = View.GONE
        }

        override fun onRenderProcessGone(view: WebView?, detail: android.webkit.RenderProcessGoneDetail?): Boolean {
            Log.e(TAG, "WebView render process gone; restarting profile session")
            val intent = Intent(this@BrowserActivity, BrowserActivity::class.java)
            intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
            startActivity(intent)
            finish()
            return true
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // --- Stage 1: resolve launch parameters and select this profile's
        // WebView data directory BEFORE any WebView is created. ---
        val launch = ProfileLaunchStore.readPendingLaunch(this)
        profileId = launch?.optString("profileId")?.takeIf { it.isNotBlank() } ?: "default"
        startUrl = normalizeUrl(launch?.optString("url")?.takeIf { it.isNotBlank() } ?: "https://www.google.com")
        customUserAgent = launch?.optString("userAgent") ?: ""
        spoofScript = launch?.optString("spoofScript") ?: ""
        proxyHost = launch?.optString("proxyHost") ?: ""
        proxyPort = launch?.optInt("proxyPort", 0) ?: 0
        proxyProtocol = (launch?.optString("proxyProtocol") ?: "none").lowercase()
        proxyUser = launch?.optString("proxyUser") ?: ""
        proxyPass = launch?.optString("proxyPass") ?: ""
        profileName = profileId

        // If this process is being reused (e.g. it was backgrounded instead
        // of closed) with a different profile's directory already selected,
        // the suffix can no longer be changed. Relaunch this activity in a
        // fresh process — the pending-launch file still holds the new
        // profile — rather than leaking one profile's storage into another.
        if (relaunchInFreshProcessIfNeeded()) {
            return
        }

        try {
            ProfileLaunchStore.applyDataDirectorySuffix(profileId)
        } catch (e: IllegalStateException) {
            Log.w(TAG, "Could not set data directory suffix (WebView already initialized): ${e.message}")
        } catch (e: Exception) {
            Log.w(TAG, "Could not set data directory suffix", e)
        }
        hostOf(startUrl)?.let { visitedDomains.add(it) }

        // --- Stage 2: build the toolbar + WebView UI. ---
        buildUi()

        // --- Stage 3: WebView settings, spoof script, proxy, cookies. ---
        configureWebView()
        restoreSavedCookies()
        applyProxyThenLoad()
    }

    /**
     * When this (reused) process already selected a different profile's
     * data directory, schedule a relaunch of this activity and exit this
     * process so the relaunch starts fresh. Returns true when a relaunch
     * was scheduled (caller must stop initializing this instance).
     */
    private fun relaunchInFreshProcessIfNeeded(): Boolean {
        val applied = ProfileLaunchStore.appliedSuffix ?: return false
        val wanted = ProfileLaunchStore.sanitizeProfileId(profileId)
        if (applied == wanted) return false

        Log.w(TAG, "Process already bound to profile '$applied'; relaunching fresh for '$wanted'")
        val intent = Intent(this, BrowserActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
        }
        val pending = PendingIntent.getActivity(
            this,
            4201,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        Handler(Looper.getMainLooper()).postDelayed({
            try {
                pending.send()
            } catch (e: Exception) {
                Log.w(TAG, "Scheduled relaunch failed", e)
            }
            Process.killProcess(Process.myPid())
        }, 500)
        finish()
        return true
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#1C1B22"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        // Top toolbar: URL bar.
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(10), dp(8), dp(6))
            setBackgroundColor(Color.parseColor("#23222B"))
        }
        urlEdit = EditText(this).apply {
            hint = "Enter URL"
            setHintTextColor(Color.parseColor("#8F8F9A"))
            setTextColor(Color.WHITE)
            textSize = 13f
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            setSingleLine(true)
            background = roundedBg("#2B2B2E", 24)
            setPadding(dp(16), dp(8), dp(16), dp(8))
            setText(startUrl)
            setOnEditorActionListener { _, actionId, event ->
                val goPressed = actionId == EditorInfo.IME_ACTION_GO ||
                    (event != null && event.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN)
                if (goPressed) {
                    loadFromUrlBar()
                    clearFocus()
                    true
                } else {
                    false
                }
            }
        }
        topBar.addView(
            urlEdit,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
        val goButton = toolbarButton("Go").apply {
            setOnClickListener { loadFromUrlBar() }
        }
        topBar.addView(goButton)

        // Firefox-style tab-count button (this profile is the single tab)
        // and overflow (⋮) menu.
        val tabsButton = toolbarButton("1").apply {
            contentDescription = "Tabs"
            setOnClickListener {
                Toast.makeText(this@BrowserActivity, "1 tab open", Toast.LENGTH_SHORT).show()
            }
        }
        topBar.addView(tabsButton)
        val menuButton = toolbarButton("⋮").apply {
            contentDescription = "Menu"
            setOnClickListener { showBrowserMenu(it) }
        }
        topBar.addView(menuButton)
        root.addView(topBar)

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            visibility = View.GONE
            progressDrawable = android.graphics.drawable.ColorDrawable(Color.parseColor("#FF7139"))
        }
        root.addView(
            progressBar,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)),
        )

        webView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
        }
        root.addView(webView)

        // Bottom toolbar: navigation, desktop mode, close profile.
        val bottomBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(6), dp(6), dp(6), dp(10))
            setBackgroundColor(Color.parseColor("#23222B"))
        }

        backButton = toolbarButton("‹ Back").apply { setOnClickListener { if (canGoBackSafe()) webView.goBack() } }
        forwardButton = toolbarButton("Fwd ›").apply { setOnClickListener { if (canGoForwardSafe()) webView.goForward() } }
        val reloadButton = toolbarButton("↻ Reload").apply { setOnClickListener { webView.reload() } }
        desktopButton = toolbarButton("Desktop: Off").apply {
            setOnClickListener { toggleDesktopMode() }
        }
        val closeButton = toolbarButton("✕ Close").apply {
            setTextColor(Color.parseColor("#FF9E7A"))
            setOnClickListener { closeSession() }
        }

        titleLabel = TextView(this).apply {
            text = "Profile: $profileName"
            setTextColor(Color.parseColor("#B8B8BE"))
            textSize = 11f
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
        }

        val bottomColumn = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
        }
        bottomColumn.addView(titleLabel)
        val controlsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        controlsRow.addView(backButton)
        controlsRow.addView(forwardButton)
        controlsRow.addView(reloadButton)
        controlsRow.addView(desktopButton)
        controlsRow.addView(closeButton)
        bottomColumn.addView(controlsRow)
        bottomBar.addView(
            bottomColumn,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT),
        )
        root.addView(bottomBar)

        setContentView(root)
    }

    private fun configureWebView() {
        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.mediaPlaybackRequiresUserGesture = false
        settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        settings.cacheMode = android.webkit.WebSettings.LOAD_DEFAULT
        settings.useWideViewPort = false
        settings.loadWithOverviewMode = false
        settings.textZoom = 100
        if (customUserAgent.isNotBlank()) {
            settings.userAgentString = customUserAgent
        }

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, true)
        }

        webView.webViewClient = ProfileWebViewClient()
        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                progressBar.progress = newProgress
                progressBar.visibility = if (newProgress >= 100) View.GONE else View.VISIBLE
            }

            override fun onReceivedTitle(view: WebView?, title: String?) {
                if (!title.isNullOrBlank()) {
                    titleLabel.text = "$profileName · $title"
                }
            }
        }
        webView.setDownloadListener { url, _, _, _, _ ->
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            } catch (e: Exception) {
                Toast.makeText(this, "No app can open this download", Toast.LENGTH_SHORT).show()
            }
        }

        // Inject the fingerprint spoof at document start so page scripts
        // only ever see the spoofed navigator/screen/canvas/WebGL values.
        if (spoofScript.isNotBlank()) {
            try {
                if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                    WebViewCompat.addDocumentStartJavaScript(webView, spoofScript, setOf("*"))
                    documentStartInstalled = true
                }
            } catch (e: Exception) {
                Log.w(TAG, "Document-start script not installed; will fall back to onPageStarted", e)
            }
        }
    }

    private fun restoreSavedCookies() {
        try {
            val saved = ProfileLaunchStore.readSavedCookies(this, profileId)
            if (saved.length() > 0) {
                val restored = ProfileLaunchStore.applyCookies(this, saved)
                Log.i(TAG, "Restored $restored cookies for profile $profileId")
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to restore saved cookies", e)
        }
    }

    /**
     * Route this process's WebView traffic through the profile's proxy via
     * androidx.webkit.ProxyController, then load the start URL once the
     * override has been applied (with a safety timeout).
     */
    private fun applyProxyThenLoad() {
        if (proxyHost.isBlank() || proxyPort !in 1..65535 || proxyProtocol == "none") {
            loadInitial()
            return
        }
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
                Log.w(TAG, "PROXY_OVERRIDE not supported by this WebView; loading directly")
                loadInitial()
                return
            }
            // androidx.webkit accepts http/https/socks proxy URL schemes.
            val scheme = when (proxyProtocol) {
                "https" -> "https"
                "socks5", "socks4", "socks" -> "socks"
                else -> "http"
            }
            val proxyUrl = "$scheme://$proxyHost:$proxyPort"
            val config = ProxyConfig.Builder()
                .addProxyRule(proxyUrl)
                .build()
            val executor = Executor { command -> command.run() }
            ProxyController.getInstance().setProxyOverride(
                config,
                executor,
                Runnable { runOnUiThread { loadInitial() } },
            )
            // Network connections are not guaranteed to use the override
            // instantly; the listener above triggers the load. This guards
            // against a listener that never fires.
            Handler(Looper.getMainLooper()).postDelayed({ loadInitial() }, 4000)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to apply proxy override, loading directly", e)
            loadInitial()
        }
    }

    private fun loadInitial() {
        if (initialLoadDone) return
        initialLoadDone = true
        progressBar.visibility = View.VISIBLE
        progressBar.progress = 5
        webView.loadUrl(startUrl)
    }

    private fun loadFromUrlBar() {
        val target = normalizeUrl(urlEdit.text?.toString() ?: "")
        webView.loadUrl(target)
    }

    /** Firefox-style overflow menu anchored to the toolbar ⋮ button. */
    private fun showBrowserMenu(anchor: View) {
        val popup = PopupMenu(this, anchor)
        popup.menu.add(0, MENU_DESKTOP, 0, if (desktopMode) "Desktop site: On" else "Desktop site")
        popup.menu.add(0, MENU_RELOAD, 1, "Reload")
        popup.menu.add(0, MENU_CLOSE, 2, "Close profile")
        popup.setOnMenuItemClickListener(object : PopupMenu.OnMenuItemClickListener {
            override fun onMenuItemClick(item: MenuItem?): Boolean {
                when (item?.itemId) {
                    MENU_DESKTOP -> toggleDesktopMode()
                    MENU_RELOAD -> webView.reload()
                    MENU_CLOSE -> closeSession()
                }
                return true
            }
        })
        popup.show()
    }

    private fun toggleDesktopMode() {
        desktopMode = !desktopMode
        val settings = webView.settings
        if (desktopMode) {
            settings.userAgentString = desktopUserAgent()
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.textZoom = 85
        } else {
            if (customUserAgent.isNotBlank()) {
                settings.userAgentString = customUserAgent
            }
            settings.useWideViewPort = false
            settings.loadWithOverviewMode = false
            settings.textZoom = 100
        }
        desktopButton.text = if (desktopMode) "Desktop: On" else "Desktop: Off"
        webView.reload()
    }

    private fun desktopUserAgent(): String {
        val current = customUserAgent
        return if (current.contains("Windows NT") || current.contains("Macintosh")) {
            current
        } else {
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
        }
    }

    private fun exportSession() {
        try {
            flushCookies()
            val domains = mutableSetOf<String>()
            domains.addAll(visitedDomains.filter { it.isNotBlank() })
            domains.addAll(ProfileLaunchStore.recordedDomains(this, profileId))
            hostOf(startUrl)?.let { domains.add(it) }
            if (domains.isNotEmpty()) {
                ProfileLaunchStore.exportCookies(this, profileId, domains)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to export profile cookies", e)
        }
    }

    private fun flushCookies() {
        try {
            CookieManager.getInstance().flush()
        } catch (e: Exception) {
            Log.w(TAG, "Cookie flush failed", e)
        }
    }

    /**
     * Export the session, leave the dashboard, and (when running in the
     * dedicated browser process) terminate this process so the next profile
     * launch gets a fresh process able to select its own data directory.
     */
    private fun closeSession() {
        exportSession()
        finish()
        if (isBrowserProcess()) {
            Process.killProcess(Process.myPid())
        }
    }

    private fun isBrowserProcess(): Boolean {
        return try {
            val name = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                android.app.Application.getProcessName()
            } else {
                null
            }
            if (!name.isNullOrBlank()) {
                name != packageName
            } else {
                val manager = getSystemService(ACTIVITY_SERVICE) as? ActivityManager
                val info = manager?.runningAppProcesses?.firstOrNull { it.pid == Process.myPid() }
                info != null && info.processName != packageName
            }
        } catch (e: Exception) {
            false
        }
    }

    private fun canGoBackSafe(): Boolean =
        try { webView.canGoBack() } catch (e: Exception) { false }

    private fun canGoForwardSafe(): Boolean =
        try { webView.canGoForward() } catch (e: Exception) { false }

    private fun updateNavButtons() {
        backButton.alpha = if (canGoBackSafe()) 1f else 0.35f
        forwardButton.alpha = if (canGoForwardSafe()) 1f else 0.35f
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            closeSession()
        }
    }

    override fun onPause() {
        super.onPause()
        if (::webView.isInitialized) {
            try {
                webView.onPause()
            } catch (e: Exception) {
                Log.w(TAG, "webView.onPause failed", e)
            }
        }
        exportSession()
    }

    override fun onResume() {
        super.onResume()
        if (::webView.isInitialized) {
            try {
                webView.onResume()
            } catch (e: Exception) {
                Log.w(TAG, "webView.onResume failed", e)
            }
        }
    }

    override fun onDestroy() {
        exportSession()
        if (::webView.isInitialized) {
            try {
                webView.removeAllViews()
                webView.destroy()
            } catch (e: Exception) {
                Log.w(TAG, "webView.destroy failed", e)
            }
        }
        super.onDestroy()
    }

    private fun toolbarButton(label: String): Button {
        return Button(this).apply {
            text = label
            setTextColor(Color.WHITE)
            textSize = 13f
            isAllCaps = false
            background = roundedBg("#2B2B2E", 10)
            setPadding(dp(10), dp(8), dp(10), dp(8))
            minimumWidth = 0
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { marginStart = dp(4) }
        }
    }

    private fun roundedBg(hex: String, radiusDp: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(Color.parseColor(hex))
        }
    }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    private fun hostOf(url: String?): String? {
        if (url.isNullOrBlank()) return null
        return try {
            Uri.parse(url).host?.takeIf { it.isNotBlank() }
        } catch (e: Exception) {
            null
        }
    }

    private fun normalizeUrl(input: String): String {
        val trimmed = input.trim()
        if (trimmed.isBlank()) return "https://www.google.com"
        return if (trimmed.contains("://")) trimmed else "https://$trimmed"
    }

    companion object {
        private const val TAG = "AntiDetectBrowser"
        private const val MENU_DESKTOP = 1
        private const val MENU_RELOAD = 2
        private const val MENU_CLOSE = 3
    }
}
