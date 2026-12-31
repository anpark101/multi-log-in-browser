package com.multiprofile.antidetect

import android.app.ActivityManager
import android.app.PendingIntent
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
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
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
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
import android.widget.PopupWindow
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.coordinatorlayout.widget.CoordinatorLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.net.Authenticator
import java.net.InetSocketAddress
import java.net.PasswordAuthentication
import java.net.URL as NetURL
import java.util.Locale
import java.util.concurrent.Executor

/**
 * True full-screen isolated browser for a single profile.
 *
 * Declared with `android:process=":profilebrowser"` so it starts in a fresh
 * process where [ProfileLaunchStore.applyDataDirectorySuffix] can run before
 * any WebView exists. Closing the profile exports its cookies to the shared
 * session file and terminates the process, so the next launch starts clean
 * and can select a different profile's data directory.
 *
 * UI (Firefox Fenix style):
 * - Edge-to-edge immersive window ([WindowCompat.setDecorFitsSystemWindows]
 *   false, system bars hidden); the WebView fills 100% of the viewport.
 * - Bottom toolbar (shield / URL pill / container+country pill / ⋮) hides on
 *   scroll-down and restores on scroll-up. The ⋮ menu's
 *   "Full Screen (Hide Bar)" locks it hidden; a swipe-up from the bottom
 *   24dp edge or tapping the translucent mini pill handle restores it.
 * - Thin top progress bar, shield pop-up with the spoofed identity, and a
 *   custom ⋮ menu.
 */
class BrowserActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var urlEdit: EditText
    private lateinit var progressBar: ProgressBar
    private lateinit var toolbar: LinearLayout
    private lateinit var miniPill: View
    private lateinit var edgeZone: View

    private var profileId: String = "default"
    private var startUrl: String = "https://www.google.com"
    private var customUserAgent: String = ""
    private var spoofScript: String = ""
    private var desktopMode: Boolean = false
    private var documentStartInstalled: Boolean = false
    private var initialLoadDone: Boolean = false
    private var initialLoadRequested: Boolean = false

    // Country identity (GoLogin-style location spoofing).
    private var acceptLanguage: String = ""
    private var countryFlag: String = ""
    private var countryName: String = ""
    private var countryCity: String = ""
    private var timezoneName: String = ""
    private var timezoneOffsetMinutes: Int = 0
    private var latitude: Double = 0.0
    private var longitude: Double = 0.0
    private var webglRenderer: String = ""
    private var osName: String = ""
    private var profileLabel: String = ""

    private var proxyHost: String = ""
    private var proxyPort: Int = 0
    private var proxyProtocol: String = "none"
    private var proxyUser: String = ""
    private var proxyPass: String = ""

    /** Toolbar visibility + "Full Screen (Hide Bar)" lock state. */
    private var toolbarVisible: Boolean = true
    private var fullScreenLocked: Boolean = false

    private val visitedDomains = mutableSetOf<String>()

    /** Hosts the user explicitly proceeded past an SSL error for this session. */
    private val sslProceedHosts = mutableSetOf<String>()
    private var sslDialogShowing: Boolean = false

    /** Shield pop-up "Exit IP" row, updated asynchronously by the probe. */
    private var exitInfoView: TextView? = null

    private inner class ProfileWebViewClient : WebViewClient() {

        override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
            super.onPageStarted(view, url, favicon)
            url?.let { current ->
                hostOf(current)?.let { host ->
                    visitedDomains.add(host)
                    ProfileLaunchStore.recordDomain(this@BrowserActivity, profileId, current)
                }
                if (!urlEdit.hasFocus()) {
                    showUrlInBar(current)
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
                    showUrlInBar(current)
                }
            }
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
            // Never silently proceed past certificate errors: sites keep
            // being blocked by default, but the user now sees the actual
            // problem and may explicitly proceed for that host (remembered
            // for this session). Free proxies commonly MITM TLS or present
            // wrong-host/expired certs, which triggers this on most sites.
            val url = error?.url
            val host = hostOf(url)?.lowercase() ?: ""
            if (url != null && host.isNotEmpty()) {
                visitedDomains.add(host)
            }
            if (host.isNotEmpty() && sslProceedHosts.contains(host)) {
                handler?.proceed()
                return
            }
            if (sslDialogShowing) {
                handler?.cancel()
                return
            }
            sslDialogShowing = true
            var responded = false
            fun answer(proceed: Boolean) {
                if (responded) return
                responded = true
                sslDialogShowing = false
                if (proceed) {
                    if (host.isNotEmpty()) sslProceedHosts.add(host)
                    handler?.proceed()
                } else {
                    handler?.cancel()
                    progressBar.visibility = View.GONE
                    Toast.makeText(this@BrowserActivity, "Blocked insecure (SSL) page", Toast.LENGTH_SHORT).show()
                }
            }
            runOnUiThread {
                val problem = when (error?.primaryError) {
                    android.net.http.SslError.SSL_NOTYETVALID -> "Certificate is not yet valid (check the device date/time)."
                    android.net.http.SslError.SSL_EXPIRED -> "Certificate has expired."
                    android.net.http.SslError.SSL_IDMISMATCH -> "Certificate was issued for a different hostname (common with intercepting free proxies)."
                    android.net.http.SslError.SSL_UNTRUSTED -> "Certificate authority is not trusted (self-signed or intercepted)."
                    android.net.http.SslError.SSL_DATE_INVALID -> "Device date/time is invalid."
                    else -> "Invalid certificate."
                }
                AlertDialog.Builder(this@BrowserActivity)
                    .setTitle("Blocked insecure (SSL) page")
                    .setMessage(
                        "Host: ${host.ifBlank { url ?: "unknown" }}\n\n$problem\n\n" +
                            "This often happens when a free proxy intercepts connections. " +
                            "Proceeding lets that proxy see the traffic — only proceed for trusted sites.",
                    )
                    .setPositiveButton("Proceed anyway") { _, _ -> answer(true) }
                    .setNegativeButton("Cancel") { _, _ -> answer(false) }
                    .setOnCancelListener { answer(false) }
                    .show()
            }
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
        acceptLanguage = launch?.optString("acceptLanguage") ?: ""
        countryFlag = launch?.optString("countryFlag") ?: ""
        countryName = launch?.optString("countryName") ?: ""
        countryCity = launch?.optString("countryCity") ?: ""
        timezoneName = launch?.optString("timezone") ?: ""
        timezoneOffsetMinutes = launch?.optDouble("timezoneOffset", 0.0)?.toInt() ?: 0
        latitude = launch?.optDouble("latitude", 0.0) ?: 0.0
        longitude = launch?.optDouble("longitude", 0.0) ?: 0.0
        webglRenderer = launch?.optString("webglRenderer") ?: ""
        osName = launch?.optString("osLabel") ?: ""
        profileLabel = launch?.optString("profileName") ?: ""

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

        // Align the process default locale with the profile country's
        // primary language so Accept-Language construction follows it.
        applyCountryLocale()

        // --- Stage 2: proxy override MUST be registered before any
        // WebView is created in this process — Chromium snapshots the
        // proxy configuration when a WebView is instantiated, so applying
        // it afterwards silently leaves traffic direct. ---
        applyProxyOverride()

        // --- Stage 3: immersive full-screen window + UI. ---
        setupImmersiveWindow()
        buildUi()

        // --- Stage 4: WebView settings, spoof script, cookies. ---
        configureWebView()
        restoreSavedCookies()
        // Loads now if no proxy override is pending; if the proxy listener
        // already fired, loadInitial() no-ops via initialLoadDone.
        loadInitial()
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

    private fun applyCountryLocale() {
        val primary = acceptLanguage.split(',').firstOrNull()?.split(';')?.firstOrNull()?.trim().orEmpty()
        if (primary.isNotBlank()) {
            try {
                Locale.setDefault(Locale.forLanguageTag(primary))
            } catch (e: Exception) {
                Log.w(TAG, "Could not apply country locale $primary", e)
            }
        }
    }

    // ------------------------------------------------------------------
    // Immersive full-screen behaviour
    // ------------------------------------------------------------------

    private fun setupImmersiveWindow() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        hideSystemBars()
    }

    private fun hideSystemBars() {
        try {
            val controller = WindowInsetsControllerCompat(window, window.decorView)
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } catch (e: Exception) {
            Log.w(TAG, "Could not hide system bars", e)
        }
    }

    private fun buildUi() {
        val root = CoordinatorLayout(this).apply {
            setBackgroundColor(Color.parseColor("#1C1B22"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        // WebView fills 100% of the viewport (edge-to-edge).
        webView = WebView(this).apply {
            layoutParams = CoordinatorLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            // Scroll-driven toolbar hide/show (nested scrolling handled by
            // the parent CoordinatorLayout too, this listener is the
            // reliable WebView scroll signal).
            setOnScrollChangeListener { _, _, scrollY, _, oldScrollY ->
                val dy = scrollY - oldScrollY
                if (dy > dp(10)) {
                    hideToolbar(locked = false)
                } else if (dy < -dp(10) && !fullScreenLocked) {
                    showToolbar()
                }
            }
        }
        root.addView(webView)

        // Thin top progress bar (#9059FF).
        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            visibility = View.GONE
            progressDrawable = ColorDrawable(Color.parseColor("#9059FF"))
        }
        val progressLp = CoordinatorLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(3),
        ).apply { gravity = Gravity.TOP }
        root.addView(progressBar, progressLp)

        // Bottom-edge gesture zone (24dp): swipe-up or tap restores the
        // toolbar while it is hidden / full-screen locked. Sits below the
        // toolbar in z-order so toolbar buttons stay clickable when shown.
        edgeZone = View(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            isClickable = true
            setOnTouchListener { _, event ->
                handleEdgeTouch(event)
            }
        }
        val edgeLp = CoordinatorLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(24),
        ).apply { gravity = Gravity.BOTTOM }
        root.addView(edgeZone, edgeLp)

        // Translucent mini pill handle (36dp × 5dp), shown while the
        // toolbar is hidden: colors #9059FF / #42414D at 45% opacity.
        miniPill = View(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(3).toFloat()
                setColor(Color.parseColor("#9059FF"))
                alpha = (0.45f * 255).toInt()
            }
            visibility = View.GONE
            contentDescription = "Show toolbar"
            setOnClickListener {
                fullScreenLocked = false
                showToolbar()
            }
        }
        val pillLp = CoordinatorLayout.LayoutParams(dp(36), dp(5)).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            bottomMargin = dp(8)
        }
        root.addView(miniPill, pillLp)

        // Bottom toolbar: 1px top border #3A3944 on #2B2A33.
        toolbar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#2B2A33"))
            layoutParams = CoordinatorLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { gravity = Gravity.BOTTOM }
        }
        val divider = View(this).apply {
            setBackgroundColor(Color.parseColor("#3A3944"))
        }
        toolbar.addView(
            divider,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1),
        )

        val barRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(6), dp(6), dp(6), dp(6))
        }

        // Fingerprint shield icon (#A470FF) → identity pop-up.
        val shieldButton = Button(this).apply {
            text = "🛡️"
            textSize = 16f
            contentDescription = "Fingerprint shield details"
            setTextColor(Color.parseColor("#A470FF"))
            background = roundedBg("#2B2A33", 999)
            minimumWidth = 0
            minimumHeight = 0
            setPadding(dp(6), dp(6), dp(6), dp(6))
            setOnClickListener { showShieldPopup(it) }
        }
        barRow.addView(
            shieldButton,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT),
        )

        // URL pill (#42414D rounded-full): lock + editable domain/URL.
        val urlPill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundedBg("#42414D", 999)
            setPadding(dp(10), dp(7), dp(10), dp(7))
        }
        val lockLabel = TextView(this).apply {
            text = "🔒"
            textSize = 11f
        }
        urlPill.addView(lockLabel)
        urlEdit = EditText(this).apply {
            hint = "Enter URL"
            setHintTextColor(Color.parseColor("#8F8F9D"))
            setTextColor(Color.parseColor("#FBFBFE"))
            textSize = 13f
            background = null
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            setSingleLine(true)
            minimumWidth = 0
            setPadding(dp(4), 0, 0, 0)
            setText(startUrl)
            setOnFocusChangeListener { _, focused ->
                if (focused) {
                    setText(webView.url ?: text.toString())
                    selectAll()
                } else {
                    showUrlInBar(text.toString())
                }
            }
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
        urlPill.addView(
            urlEdit,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
        )
        val urlLp = LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1f,
        ).apply { marginStart = dp(4); marginEnd = dp(4) }
        barRow.addView(urlPill, urlLp)

        // Container + country pill, e.g. "🇩🇪 Work".
        val containerPill = TextView(this).apply {
            val label = listOf(countryFlag, shortProfileName())
                .filter { it.isNotBlank() }
                .joinToString(" ")
                .ifBlank { profileId }
            text = label
            setTextColor(Color.parseColor("#FBFBFE"))
            textSize = 11f
            maxLines = 1
            setSingleLine(true)
            ellipsize = android.text.TextUtils.TruncateAt.END
            // Cap the pill width so it can never starve the URL pill —
            // the address bar gets all remaining space in the row.
            setMaxWidth(dp(96))
            background = roundedBg("#9059FF", 999)
            setPadding(dp(8), dp(6), dp(8), dp(6))
            contentDescription = "Container $label"
        }
        barRow.addView(containerPill)

        // ⋮ overflow menu.
        val menuButton = Button(this).apply {
            text = "⋮"
            textSize = 18f
            setTextColor(Color.parseColor("#FBFBFE"))
            background = roundedBg("#2B2A33", 999)
            minimumWidth = 0
            minimumHeight = 0
            contentDescription = "Menu"
            setPadding(dp(8), dp(5), dp(8), dp(5))
            setOnClickListener { showBrowserMenu(it) }
        }
        barRow.addView(menuButton)

        toolbar.addView(barRow)
        root.addView(toolbar)

        // Keep the toolbar clear of the gesture/navigation inset while
        // still drawing edge-to-edge behind the system bars.
        var baseBottomPad: Int = -1
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val row = toolbar.getChildAt(1)
            if (row != null) {
                if (baseBottomPad < 0) baseBottomPad = row.paddingBottom
                row.setPadding(
                    row.paddingLeft,
                    row.paddingTop,
                    row.paddingRight,
                    baseBottomPad + bars.bottom,
                )
            }
            insets
        }

        setContentView(root)
    }

    private var edgeDownY: Float = 0f
    private var edgeGestureFired: Boolean = false

    private fun handleEdgeTouch(event: MotionEvent): Boolean {
        if (toolbarVisible && !fullScreenLocked) return false
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                edgeDownY = event.rawY
                edgeGestureFired = false
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                val dy = event.rawY - edgeDownY
                if (dy < -dp(10).toFloat() && !edgeGestureFired) {
                    edgeGestureFired = true
                    fullScreenLocked = false
                    showToolbar()
                }
                return true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                if (!edgeGestureFired && event.actionMasked == MotionEvent.ACTION_UP) {
                    // Simple tap on the edge/pill restores the toolbar.
                    fullScreenLocked = false
                    showToolbar()
                }
                return true
            }
        }
        return false
    }

    private fun hideToolbar(locked: Boolean) {
        if (locked) fullScreenLocked = true
        if (!toolbarVisible) return
        toolbarVisible = false
        val target = toolbar.height.toFloat().coerceAtLeast(dp(48).toFloat())
        toolbar.animate().translationY(target).setDuration(220)
            .withEndAction { if (!toolbarVisible) toolbar.visibility = View.INVISIBLE }
            .start()
        miniPill.visibility = View.VISIBLE
    }

    private fun showToolbar() {
        if (toolbarVisible && toolbar.translationY == 0f) return
        toolbarVisible = true
        toolbar.visibility = View.VISIBLE
        toolbar.animate().translationY(0f).setDuration(200).start()
        miniPill.visibility = View.GONE
    }

    private fun shortProfileName(): String {
        if (profileLabel.isNotBlank()) return profileLabel.take(24)
        val cleaned = profileId.replace(Regex("^(profile_|draft_)"), "").take(24)
        return cleaned.ifBlank { "Profile" }
    }

    private fun showUrlInBar(url: String) {
        if (!::urlEdit.isInitialized) return
        val host = hostOf(url)
        val display = if (!host.isNullOrBlank() && !urlEdit.hasFocus()) host else url
        if (urlEdit.text?.toString() != display) {
            urlEdit.setText(display)
        }
        urlEdit.setSelection(urlEdit.text?.length ?: 0)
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
        // Geolocation follows the spoofed profile country (the document-
        // start script answers getCurrentPosition with the profile
        // coordinates; permission prompts are granted for this profile).
        settings.setGeolocationEnabled(true)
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

            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?,
            ) {
                // Profile containers are pre-authorized for their spoofed
                // location; retain=false so it is re-granted per origin.
                callback?.invoke(origin, true, false)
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
        // only ever see the spoofed navigator/screen/canvas/WebGL values,
        // timezone and geolocation.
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
    /**
     * Register the profile's proxy with [ProxyController] BEFORE the
     * WebView is created (see onCreate). The listener (with a 4s safety
     * timeout) triggers the initial load once Chromium has applied the
     * override; [loadInitial] parks the request if the WebView does not
     * exist yet.
     */
    private fun applyProxyOverride() {
        if (proxyHost.isBlank() || proxyPort !in 1..65535 || proxyProtocol == "none") {
            return
        }
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
                Log.w(TAG, "PROXY_OVERRIDE not supported by this WebView; traffic will be direct")
                return
            }
            val scheme = when (proxyProtocol) {
                "https" -> "https"
                "socks5", "socks4", "socks" -> "socks"
                else -> "http"
            }
            // Authenticated proxies need credentials in the proxy URL —
            // without them Chromium cannot authenticate and falls back.
            val credentials = if (proxyUser.isNotEmpty()) {
                "${Uri.encode(proxyUser)}:${Uri.encode(proxyPass)}@"
            } else {
                ""
            }
            val proxyUrl = "$scheme://$credentials$proxyHost:$proxyPort"
            val config = ProxyConfig.Builder()
                .addProxyRule(proxyUrl)
                .build()
            val executor = Executor { command -> command.run() }
            ProxyController.getInstance().setProxyOverride(
                config,
                executor,
                Runnable {
                    Log.i(TAG, "Proxy override applied: $scheme://$proxyHost:$proxyPort")
                    runOnUiThread { loadInitial() }
                },
            )
            Handler(Looper.getMainLooper()).postDelayed({ loadInitial() }, 4000)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to apply proxy override; traffic will be direct", e)
        }
    }

    private fun loadInitial() {
        if (initialLoadDone) return
        if (!::webView.isInitialized) {
            initialLoadRequested = true
            return
        }
        initialLoadDone = true
        progressBar.visibility = View.VISIBLE
        progressBar.progress = 5
        val headers = mutableMapOf<String, String>()
        if (acceptLanguage.isNotBlank()) {
            headers["Accept-Language"] = acceptLanguage
        }
        webView.loadUrl(startUrl, headers)
    }

    private fun loadFromUrlBar() {
        webView.loadUrl(normalizeUrl(urlEdit.text?.toString() ?: ""))
    }

    // ------------------------------------------------------------------
    // Shield pop-up + ⋮ menu
    // ------------------------------------------------------------------

    private fun formattedOffset(): String {
        val sign = if (timezoneOffsetMinutes < 0) "-" else "+"
        val abs = kotlin.math.abs(timezoneOffsetMinutes)
        return "UTC$sign${(abs / 60).toString().padStart(2, '0')}:${(abs % 60).toString().padStart(2, '0')}"
    }

    private fun osDisplayName(): String {
        val raw = osName.lowercase()
        return when {
            raw.contains("windows") -> "Windows"
            raw.contains("mac") -> "macOS"
            raw.contains("android") -> "Android"
            customUserAgent.contains("Windows NT") -> "Windows"
            customUserAgent.contains("Macintosh") -> "macOS"
            customUserAgent.contains("Android") -> "Android"
            else -> osName.ifBlank { "Android" }
        }
    }

    private fun showShieldPopup(anchor: View) {
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#2B2A33", 12)
            setPadding(dp(14), dp(12), dp(14), dp(12))
        }
        val title = TextView(this).apply {
            text = "🛡️ Fingerprint Shield"
            setTextColor(Color.parseColor("#A470FF"))
            textSize = 14f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        }
        container.addView(title)

        val proxyLine = if (proxyHost.isNotBlank() && proxyProtocol != "none") {
            "$proxyHost:$proxyPort (${proxyProtocol.uppercase()})"
        } else {
            "Direct / System VPN"
        }
        val rows = listOf(
            "Location" to listOf(countryFlag, countryCity, countryName).filter { it.isNotBlank() }.joinToString(" "),
            "Timezone" to listOf(timezoneName, formattedOffset()).filter { it.isNotBlank() }.joinToString(" "),
            "GPS" to if (latitude != 0.0 || longitude != 0.0) {
                String.format(Locale.US, "%.5f, %.5f", latitude, longitude)
            } else {
                "—"
            },
            "Proxy IP" to proxyLine,
            "Spoofed OS" to osDisplayName(),
            "WebGL renderer" to webglRenderer.ifBlank { "—" },
            "Languages" to acceptLanguage.ifBlank { "—" },
        )
        val exitRow = TextView(this).apply {
            text = "Exit IP:  checking…"
            setTextColor(Color.parseColor("#CFCFD8"))
            textSize = 12f
            setPadding(0, dp(4), 0, 0)
        }
        exitInfoView = exitRow
        for ((label, value) in rows) {
            val row = TextView(this).apply {
                text = "$label:  $value"
                setTextColor(Color.parseColor("#CFCFD8"))
                textSize = 12f
                setPadding(0, dp(4), 0, 0)
            }
            container.addView(row)
        }
        container.addView(exitRow)
        probeExitCountry()

        container.measure(
            View.MeasureSpec.makeMeasureSpec(dp(300), View.MeasureSpec.AT_MOST),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
        )
        val popup = PopupWindow(
            container,
            container.measuredWidth.coerceAtLeast(dp(240)),
            container.measuredHeight,
            true,
        ).apply {
            elevation = dp(8).toFloat()
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            isOutsideTouchable = true
            setOnDismissListener { exitInfoView = null }
        }
        popup.showAsDropDown(anchor, 0, -anchor.height - container.measuredHeight - dp(8), Gravity.START)
    }

    /**
     * Probe the IP-geolocation country of the connection this profile is
     * ACTUALLY exiting through (via its proxy when configured, otherwise
     * direct / system VPN) and show it in the shield pop-up next to the
     * spoofed country, so mismatches are obvious. Websites determine
     * "country" primarily from this exit IP.
     */
    private fun probeExitCountry() {
        Thread {
            var text = "Exit IP:  lookup failed"
            try {
                val url = NetURL(
                    "http://ip-api.com/json/?fields=status,message,country,countryCode,city,query",
                )
                val proxy: java.net.Proxy = when (proxyProtocol) {
                    "socks5", "socks4" -> java.net.Proxy(
                        java.net.Proxy.Type.SOCKS,
                        InetSocketAddress(proxyHost, proxyPort),
                    )
                    "http", "https" -> java.net.Proxy(
                        java.net.Proxy.Type.HTTP,
                        InetSocketAddress(proxyHost, proxyPort),
                    )
                    else -> java.net.Proxy.NO_PROXY
                }
                if (proxyUser.isNotEmpty() && proxyProtocol != "none") {
                    Authenticator.setDefault(
                        object : Authenticator() {
                            override fun getPasswordAuthentication(): PasswordAuthentication =
                                PasswordAuthentication(proxyUser, proxyPass.toCharArray())
                        },
                    )
                }
                val conn = url.openConnection(proxy) as java.net.HttpURLConnection
                conn.connectTimeout = 10000
                conn.readTimeout = 10000
                conn.setRequestProperty("User-Agent", "MultiLoginBrowser/1.0")
                if (conn.responseCode == 200) {
                    val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
                    if (json.optString("status").equals("success", ignoreCase = true)) {
                        val ip = json.optString("query")
                        val code = json.optString("countryCode")
                        val name = json.optString("country")
                        val city = json.optString("city")
                        val where = listOf(name, city).filter { it.isNotBlank() }.joinToString(", ")
                        val matches = name.equals(countryName, ignoreCase = true)
                        text = buildString {
                            append("Exit IP:  ")
                            if (ip.isNotBlank()) append("$ip · ")
                            if (where.isNotBlank()) append("$where ")
                            append("($code)")
                            if (countryName.isNotBlank()) {
                                append(if (matches) "  ✓ matches profile" else "  ⚠ differs from profile ($countryFlag $countryName)")
                            }
                        }
                    } else {
                        text = "Exit IP:  ${json.optString("message", "lookup failed")}"
                    }
                } else {
                    text = "Exit IP:  lookup failed (HTTP ${conn.responseCode})"
                }
            } catch (e: Exception) {
                text = "Exit IP:  lookup failed (${e.message ?: e.javaClass.simpleName})"
            }
            runOnUiThread {
                exitInfoView?.text = text
            }
        }.start()
    }

    private fun showBrowserMenu(anchor: View) {
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#2B2A33", 12)
            setPadding(dp(6), dp(6), dp(6), dp(6))
        }

        lateinit var popup: PopupWindow
        fun dismiss() {
            if (popup.isShowing) popup.dismiss()
        }

        fun menuItem(label: String, enabled: Boolean = true, action: () -> Unit) {
            val item = TextView(this).apply {
                text = label
                setTextColor(Color.parseColor(if (enabled) "#FBFBFE" else "#8F8F9D"))
                textSize = 14f
                setPadding(dp(12), dp(10), dp(12), dp(10))
                background = roundedBg("#2B2A33", 8)
                isClickable = enabled
                setOnClickListener {
                    dismiss()
                    action()
                }
            }
            container.addView(item)
        }

        menuItem(if (fullScreenLocked) "Exit Full Screen" else "Full Screen (Hide Bar)") {
            if (fullScreenLocked) {
                fullScreenLocked = false
                showToolbar()
            } else {
                hideToolbar(locked = true)
            }
        }
        menuItem("Back") {
            if (webView.canGoBack()) webView.goBack()
        }
        menuItem("Forward") {
            if (webView.canGoForward()) webView.goForward()
        }
        menuItem("Reload") {
            webView.reload()
        }
        menuItem(if (desktopMode) "Desktop Site: On" else "Desktop Site") {
            toggleDesktopMode()
        }
        menuItem("Clear Profile Cache") {
            webView.clearCache(true)
            Toast.makeText(this, "Profile cache cleared", Toast.LENGTH_SHORT).show()
        }
        menuItem("Save Session & Exit") {
            closeSession()
        }

        container.measure(
            View.MeasureSpec.makeMeasureSpec(dp(260), View.MeasureSpec.AT_MOST),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
        )
        popup = PopupWindow(
            container,
            container.measuredWidth.coerceAtLeast(dp(220)),
            container.measuredHeight,
            true,
        ).apply {
            elevation = dp(8).toFloat()
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            isOutsideTouchable = true
        }
        popup.showAsDropDown(anchor, -container.measuredWidth + anchor.width, -anchor.height - container.measuredHeight - dp(8), Gravity.END)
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

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::toolbar.isInitialized && !toolbarVisible) {
            fullScreenLocked = false
            showToolbar()
        } else if (::webView.isInitialized && webView.canGoBack()) {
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
        hideSystemBars()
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

    private fun roundedBg(hex: String, radiusDp: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(Color.parseColor(hex))
            setStroke(1, Color.parseColor("#3A3944"))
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
    }
}
