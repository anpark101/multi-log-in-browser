package com.multiprofile.antidetect

import android.content.Context
import android.net.Uri
import android.os.Build
import android.util.Base64
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebView
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/**
 * Shared on-disk hand-off between the dashboard process and the isolated
 * profile-browser process.
 *
 * Why a separate process? Android only allows
 * [WebView.setDataDirectorySuffix] before the first WebView in a process is
 * created, and the Capacitor dashboard already owns a WebView in the main
 * process. Running `BrowserActivity` in its own `:profilebrowser` process
 * lets it pick a fresh per-profile data directory (cookies, cache,
 * IndexedDB, local storage) before any WebView exists there. Launch
 * parameters and exported session cookies travel through private files in
 * `filesDir`, which are shared across the app's processes.
 */
internal object ProfileLaunchStore {
    const val TAG = "AntiDetectBrowser"
    private const val PREFS_NAME = "antidetect_profiles"
    private const val PENDING_FILE = "pending_profile_launch.json"

    @Volatile
    var suffixApplied: Boolean = false
        private set

    /** The suffix this process actually selected, once applied. */
    @Volatile
    var appliedSuffix: String? = null
        private set

    fun sanitizeProfileId(raw: String?): String {
        val cleaned = (raw ?: "").replace(Regex("[^A-Za-z0-9_-]"), "_")
        return if (cleaned.isBlank()) "default" else cleaned.take(64)
    }

    fun prefs(context: Context) =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    /**
     * Point this process's WebView storage at the profile's own directory.
     * Must run before the first WebView/CookieManager use in this process;
     * throws [IllegalStateException] in the dashboard process (already
     * initialized), which callers catch — the browser process is where the
     * call actually takes effect.
     */
    fun applyDataDirectorySuffix(profileId: String): Boolean {
        if (suffixApplied) return true
        val suffix = sanitizeProfileId(profileId)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WebView.setDataDirectorySuffix(suffix)
        }
        suffixApplied = true
        appliedSuffix = suffix
        Log.i(TAG, "WebView data directory suffix applied: $suffix")
        return true
    }

    fun sessionFile(context: Context, profileId: String): File {
        val dir = File(context.filesDir, "sessions")
        if (!dir.exists()) dir.mkdirs()
        return File(dir, "${sanitizeProfileId(profileId)}.cookies.json")
    }

    fun writeJsonFile(file: File, contents: String) {
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, file.name + ".tmp")
        tmp.writeText(contents)
        if (!tmp.renameTo(file)) {
            file.writeText(contents)
            tmp.delete()
        }
    }

    fun writePendingLaunch(context: Context, launch: JSONObject) {
        writeJsonFile(File(context.filesDir, PENDING_FILE), launch.toString())
    }

    fun readPendingLaunch(context: Context): JSONObject? {
        val file = File(context.filesDir, PENDING_FILE)
        if (!file.exists()) return null
        return try {
            JSONObject(file.readText())
        } catch (e: Exception) {
            Log.w(TAG, "Unreadable pending launch file", e)
            null
        }
    }

    fun clearPendingLaunch(context: Context) {
        try {
            File(context.filesDir, PENDING_FILE).delete()
        } catch (e: Exception) {
            Log.w(TAG, "Could not clear pending launch file", e)
        }
    }

    fun recordDomain(context: Context, profileId: String, url: String?) {
        val host = try {
            Uri.parse(url ?: "").host
        } catch (e: Exception) {
            null
        }
        if (host.isNullOrBlank()) return
        val key = "domains_${sanitizeProfileId(profileId)}"
        val current = prefs(context).getStringSet(key, emptySet<String>()) ?: emptySet<String>()
        if (!current.contains(host)) {
            prefs(context).edit().putStringSet(key, current + host).apply()
        }
    }

    fun recordedDomains(context: Context, profileId: String): Set<String> {
        val key = "domains_${sanitizeProfileId(profileId)}"
        return prefs(context).getStringSet(key, emptySet<String>()) ?: emptySet<String>()
    }

    /** Parse a CookieManager cookie string ("a=1; b=2") into a JSON array. */
    fun parseCookiePairs(cookieString: String?, domain: String, path: String = "/"): JSONArray {
        val out = JSONArray()
        if (cookieString.isNullOrBlank()) return out
        for (rawPart in cookieString.split(";")) {
            val part = rawPart.trim()
            val eq = part.indexOf('=')
            if (eq <= 0) continue
            out.put(
                JSONObject()
                    .put("name", part.substring(0, eq).trim())
                    .put("value", part.substring(eq + 1).trim())
                    .put("domain", domain)
                    .put("path", path)
            )
        }
        return out
    }

    fun formatCookieExpiry(epochMillis: Long): String {
        val format = SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US)
        format.timeZone = TimeZone.getTimeZone("GMT")
        return format.format(epochMillis)
    }

    /** Export every cookie visible for [domains] from this process's CookieManager. */
    fun exportCookies(context: Context, profileId: String, domains: Set<String>): JSONArray {
        val manager = CookieManager.getInstance()
        val all = JSONArray()
        for (domain in domains) {
            val host = domain.trimStart('.')
            if (host.isBlank()) continue
            val fromHttps = parseCookiePairs(manager.getCookie("https://$host/"), host)
            val fromHttp = parseCookiePairs(manager.getCookie("http://$host/"), host)
            for (i in 0 until fromHttps.length()) all.put(fromHttps.get(i))
            for (i in 0 until fromHttp.length()) all.put(fromHttp.get(i))
        }
        writeJsonFile(sessionFile(context, profileId), all.toString())
        return all
    }

    /** Load a saved session (written by the browser process / restore call). */
    fun readSavedCookies(context: Context, profileId: String): JSONArray {
        val file = sessionFile(context, profileId)
        if (!file.exists()) return JSONArray()
        return try {
            JSONArray(file.readText())
        } catch (e: Exception) {
            Log.w(TAG, "Unreadable session file for profile $profileId", e)
            JSONArray()
        }
    }

    /** Apply a saved session to this process's CookieManager. */
    fun applyCookies(context: Context, cookies: JSONArray): Int {
        val manager = CookieManager.getInstance()
        var restored = 0
        for (i in 0 until cookies.length()) {
            val cookie = cookies.optJSONObject(i) ?: continue
            val name = cookie.optString("name")
            val value = cookie.optString("value")
            if (name.isBlank()) continue
            val domain = cookie.optString("domain").trimStart('.').ifBlank { "localhost" }
            val path = cookie.optString("path").ifBlank { "/" }
            val secure = cookie.optBoolean("secure", false)
            val scheme = if (secure) "https" else "http"
            val builder = StringBuilder()
            builder.append(name).append('=').append(value)
            builder.append("; Path=").append(path)
            builder.append("; Domain=").append(domain)
            val expires = cookie.optLong("expires", 0L)
            if (expires > 0L) {
                builder.append("; Expires=").append(formatCookieExpiry(expires))
            }
            val sameSite = cookie.optString("sameSite")
            if (sameSite.isNotBlank()) {
                builder.append("; SameSite=").append(sameSite)
            }
            if (secure) builder.append("; Secure")
            if (cookie.optBoolean("httpOnly", false)) builder.append("; HttpOnly")
            manager.setCookie("$scheme://$domain$path", builder.toString())
            restored += 1
        }
        manager.flush()
        return restored
    }

    fun deleteProfileFiles(context: Context, profileId: String): Boolean {
        val suffix = sanitizeProfileId(profileId)
        var ok = true
        try {
            sessionFile(context, suffix).delete()
        } catch (e: Exception) {
            ok = false
            Log.w(TAG, "Could not delete session file for $suffix", e)
        }
        prefs(context).edit().remove("domains_$suffix").apply()
        // WebView per-profile data directories live next to the default
        // "app_webview" directory and contain the suffix in their name.
        try {
            val dataDir = context.dataDir
            dataDir.listFiles()?.forEach { child ->
                if (child.isDirectory && child.name.contains(suffix) && child.name != "app_webview") {
                    deleteRecursively(child)
                }
            }
            // Older layouts nest the suffix inside app_webview itself.
            File(dataDir, "app_webview/$suffix").let { nested ->
                if (nested.exists()) deleteRecursively(nested)
            }
        } catch (e: Exception) {
            ok = false
            Log.w(TAG, "Could not delete WebView data directory for $suffix", e)
        }
        return ok
    }

    private fun deleteRecursively(file: File) {
        if (file.isDirectory) {
            file.listFiles()?.forEach { deleteRecursively(it) }
        }
        file.delete()
    }
}

/**
 * Capacitor bridge plugin exposing native multi-profile browser control to
 * the React dashboard. The heavy lifting (isolated WebView, proxy routing,
 * spoof injection) happens in [BrowserActivity] inside the
 * `:profilebrowser` process; this plugin lives in the dashboard process and
 * hands launch parameters over through [ProfileLaunchStore].
 */
@CapacitorPlugin(name = "AntiDetectBrowser")
class AntiDetectBrowserPlugin : Plugin() {

    /**
     * Launch [BrowserActivity] for a profile with its own data-directory
     * suffix, proxy, user-agent and document-start spoof script.
     */
    @PluginMethod
    fun launchProfile(call: PluginCall) {
        val profileId = call.getString("profileId")?.takeIf { it.isNotBlank() }
        if (profileId == null) {
            call.reject("launchProfile requires a profileId")
            return
        }
        val context = context ?: run {
            call.reject("No Android context available")
            return
        }
        val url = call.getString("url")?.takeIf { it.isNotBlank() } ?: "https://www.google.com"

        val launch = JSONObject()
            .put("profileId", profileId)
            .put("url", url)
            .put("proxyHost", call.getString("proxyHost") ?: "")
            .put("proxyPort", call.getInt("proxyPort") ?: 0)
            .put("proxyUser", call.getString("proxyUser") ?: "")
            .put("proxyPass", call.getString("proxyPass") ?: "")
            .put("proxyProtocol", call.getString("proxyProtocol") ?: "none")
            .put("userAgent", call.getString("userAgent") ?: "")
            .put("spoofScript", call.getString("spoofScript") ?: "")
            .put("acceptLanguage", call.getString("acceptLanguage") ?: "")
            .put("countryFlag", call.getString("countryFlag") ?: "")
            .put("countryName", call.getString("countryName") ?: "")
            .put("countryCity", call.getString("countryCity") ?: "")
            .put("timezone", call.getString("timezone") ?: "")
            .put("timezoneOffset", call.getDouble("timezoneOffset") ?: 0.0)
            .put("latitude", call.getDouble("latitude") ?: 0.0)
            .put("longitude", call.getDouble("longitude") ?: 0.0)
            .put("webglRenderer", call.getString("webglRenderer") ?: "")
            .put("osLabel", call.getString("osLabel") ?: "")
            .put("profileName", call.getString("profileName") ?: "")
            .put("profileIndex", call.getInt("profileIndex") ?: -1)
            .put("profileCount", call.getInt("profileCount") ?: 1)

        try {
            ProfileLaunchStore.writePendingLaunch(context, launch)
            ProfileLaunchStore.recordDomain(context, profileId, url)
        } catch (e: Exception) {
            call.reject("Could not stage profile launch: ${e.message}")
            return
        }

        // Best-effort in this (dashboard) process: WebView is already
        // initialized here, so this throws and is logged. The browser
        // process applies the suffix before creating any WebView.
        try {
            ProfileLaunchStore.applyDataDirectorySuffix(profileId)
        } catch (e: IllegalStateException) {
            Log.i(
                ProfileLaunchStore.TAG,
                "Dashboard process already owns a WebView; suffix will be applied in the browser process.",
            )
        }

        val activity = activity
        val intent = android.content.Intent(context, BrowserActivity::class.java)
        intent.flags = android.content.Intent.FLAG_ACTIVITY_NEW_TASK
        if (activity != null) {
            activity.runOnUiThread { activity.startActivity(intent) }
        } else {
            context.startActivity(intent)
        }

        val result = JSObject()
            .put("launched", true)
            .put("profileId", profileId)
        call.resolve(result)
    }

    /**
     * Read the profile's cookies. The browser process exports them to a
     * private session file on pause/close; when that file is absent we fall
     * back to whatever this process's CookieManager can see for the
     * profile's recorded domains.
     */
    @PluginMethod
    fun extractProfileSession(call: PluginCall) {
        val profileId = call.getString("profileId")?.takeIf { it.isNotBlank() }
        if (profileId == null) {
            call.reject("extractProfileSession requires a profileId")
            return
        }
        val context = context ?: run {
            call.reject("No Android context available")
            return
        }

        var cookies = ProfileLaunchStore.readSavedCookies(context, profileId)
        if (cookies.length() == 0) {
            val domains = ProfileLaunchStore.recordedDomains(context, profileId)
            if (domains.isNotEmpty()) {
                cookies = ProfileLaunchStore.exportCookies(context, profileId, domains)
            }
        }

        val result = JSObject()
            .put("cookiesJson", cookies.toString())
            .put("cookies", cookies)
        call.resolve(result)
    }

    /**
     * Persist a session so the browser process restores it on next launch
     * (and apply it to this process's CookieManager as a courtesy).
     */
    @PluginMethod
    fun restoreProfileSession(call: PluginCall) {
        val profileId = call.getString("profileId")?.takeIf { it.isNotBlank() }
        if (profileId == null) {
            call.reject("restoreProfileSession requires a profileId")
            return
        }
        val cookiesJson = call.getString("cookiesJson")
            ?: run {
                call.reject("restoreProfileSession requires cookiesJson")
                return
            }
        val context = context ?: run {
            call.reject("No Android context available")
            return
        }

        val cookies = try {
            JSONArray(cookiesJson)
        } catch (e: Exception) {
            call.reject("cookiesJson is not a valid JSON array: ${e.message}")
            return
        }

        ProfileLaunchStore.writeJsonFile(
            ProfileLaunchStore.sessionFile(context, profileId),
            cookies.toString(),
        )
        val restored = try {
            ProfileLaunchStore.applyCookies(context, cookies)
        } catch (e: Exception) {
            Log.w(ProfileLaunchStore.TAG, "CookieManager restore failed", e)
            cookies.length()
        }

        call.resolve(JSObject().put("restored", restored))
    }

    /**
     * Delete a profile's session file, recorded domains, cookies visible to
     * this process, and its isolated WebView data directory.
     */
    @PluginMethod
    fun deleteProfileData(call: PluginCall) {
        val profileId = call.getString("profileId")?.takeIf { it.isNotBlank() }
        if (profileId == null) {
            call.reject("deleteProfileData requires a profileId")
            return
        }
        val context = context ?: run {
            call.reject("No Android context available")
            return
        }

        // Expire cookies for the recorded domains in this process.
        try {
            val manager = CookieManager.getInstance()
            for (domain in ProfileLaunchStore.recordedDomains(context, profileId)) {
                val host = domain.trimStart('.')
                val existing = JSONArray()
                existing.put(manager.getCookie("https://$host/") ?: "")
                existing.put(manager.getCookie("http://$host/") ?: "")
                for (i in 0 until existing.length()) {
                    val pairs = ProfileLaunchStore.parseCookiePairs(existing.optString(i), host)
                    for (j in 0 until pairs.length()) {
                        val cookie = pairs.optJSONObject(j) ?: continue
                        val name = cookie.optString("name")
                        if (name.isBlank()) continue
                        manager.setCookie(
                            "https://$host/",
                            "$name=; Path=/; Domain=$host; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
                        )
                    }
                }
            }
            manager.flush()
        } catch (e: Exception) {
            Log.w(ProfileLaunchStore.TAG, "Cookie cleanup failed", e)
        }

        val deleted = ProfileLaunchStore.deleteProfileFiles(context, profileId)
        call.resolve(JSObject().put("deleted", deleted))
    }

    /**
     * Verify a proxy endpoint from native code: TCP connect plus a minimal
     * protocol handshake (HTTP proxy request / SOCKS greeting), so the
     * result reflects real proxy reachability, not just an open port.
     */
    @PluginMethod
    fun testProxy(call: PluginCall) {
        val host = call.getString("host")?.trim().orEmpty()
        val port = call.getInt("port") ?: 0
        val protocol = (call.getString("protocol") ?: "http").lowercase(Locale.US)
        val username = call.getString("username") ?: ""
        val password = call.getString("password") ?: ""

        if (host.isBlank() || port !in 1..65535) {
            call.resolve(
                JSObject()
                    .put("reachable", false)
                    .put("latencyMs", 0)
                    .put("message", "Host and a valid port (1-65535) are required."),
            )
            return
        }

        Thread {
            val started = System.currentTimeMillis()
            var reachable = false
            var message = ""
            try {
                Socket().use { socket ->
                    socket.connect(InetSocketAddress(host, port), 5000)
                    socket.soTimeout = 5000
                    val input = socket.getInputStream()
                    val output = socket.getOutputStream()
                    when (protocol) {
                        "socks5" -> {
                            val methods: ByteArray = if (username.isNotEmpty()) {
                                byteArrayOf(5, 2, 0, 2)
                            } else {
                                byteArrayOf(5, 1, 0)
                            }
                            output.write(methods)
                            output.flush()
                            val version = input.read()
                            val method = input.read()
                            if (version == 5 && method == 0) {
                                reachable = true
                                message = "SOCKS5 proxy answered at $host:$port."
                            } else if (version == 5 && method == 2 && username.isNotEmpty()) {
                                val userBytes = username.toByteArray(Charsets.UTF_8)
                                val passBytes = password.toByteArray(Charsets.UTF_8)
                                val auth = ByteArray(3 + userBytes.size + passBytes.size)
                                auth[0] = 1
                                auth[1] = userBytes.size.toByte()
                                System.arraycopy(userBytes, 0, auth, 2, userBytes.size)
                                auth[2 + userBytes.size] = passBytes.size.toByte()
                                System.arraycopy(passBytes, 0, auth, 3 + userBytes.size, passBytes.size)
                                output.write(auth)
                                output.flush()
                                input.read() // sub-negotiation version
                                val status = input.read()
                                reachable = status == 0
                                message = if (reachable) {
                                    "SOCKS5 proxy authenticated at $host:$port."
                                } else {
                                    "SOCKS5 authentication rejected by $host:$port."
                                }
                            } else {
                                message = "Endpoint at $host:$port did not complete a SOCKS5 handshake."
                            }
                        }
                        "socks4" -> {
                            val ip = java.net.InetAddress.getByName(host).address
                            val userBytes = username.toByteArray(Charsets.UTF_8)
                            val request = ByteArray(9 + ip.size + userBytes.size)
                            request[0] = 4
                            request[1] = 1
                            request[2] = (port ushr 8).toByte()
                            request[3] = port.toByte()
                            System.arraycopy(ip, 0, request, 4, ip.size)
                            System.arraycopy(userBytes, 0, request, 8, userBytes.size)
                            output.write(request)
                            output.flush()
                            val reply = ByteArray(8)
                            var readTotal = 0
                            while (readTotal < reply.size) {
                                val n = input.read(reply, readTotal, reply.size - readTotal)
                                if (n < 0) break
                                readTotal += n
                            }
                            reachable = readTotal >= 2 && reply[1].toInt() == 90
                            message = if (reachable) {
                                "SOCKS4 proxy answered at $host:$port."
                            } else {
                                "SOCKS4 handshake failed at $host:$port."
                            }
                        }
                        else -> {
                            // HTTP / HTTPS proxy: send an absolute-form GET.
                            val target = "http://example.com/"
                            val request = StringBuilder()
                            request.append("GET ").append(target).append(" HTTP/1.1\r\n")
                            request.append("Host: example.com\r\n")
                            if (username.isNotEmpty()) {
                                val credentials = Base64.encodeToString(
                                    "$username:$password".toByteArray(Charsets.UTF_8),
                                    Base64.NO_WRAP,
                                )
                                request.append("Proxy-Authorization: Basic ").append(credentials).append("\r\n")
                            }
                            request.append("Proxy-Connection: close\r\n")
                            request.append("Connection: close\r\n\r\n")
                            output.write(request.toString().toByteArray(Charsets.US_ASCII))
                            output.flush()
                            val buffer = ByteArray(256)
                            val count = input.read(buffer)
                            val reply = if (count > 0) String(buffer, 0, count, Charsets.US_ASCII) else ""
                            reachable = reply.startsWith("HTTP/")
                            message = if (reachable) {
                                "HTTP proxy answered at $host:$port (${reply.lineSequence().firstOrNull() ?: "OK"})."
                            } else {
                                "Endpoint at $host:$port did not answer as an HTTP proxy."
                            }
                        }
                    }
                }
            } catch (e: Exception) {
                reachable = false
                message = "Could not reach $host:$port — ${e.message ?: e.javaClass.simpleName}"
            }
            val latency = (System.currentTimeMillis() - started).toInt()
            call.resolve(
                JSObject()
                    .put("reachable", reachable)
                    .put("latencyMs", latency)
                    .put("message", message),
            )
        }.start()
    }

    /**
     * Probe the exit country/IP geolocation THROUGH the given proxy by
     * fetching ip-api.com over a proxied HttpURLConnection. With protocol
     * "none" the probe goes over the current connection (system VPN).
     * Powers the dashboard's "Check Proxy & Auto-Match Country" action.
     */
    @PluginMethod
    fun detectProxyCountry(call: PluginCall) {
        val host = call.getString("host")?.trim().orEmpty()
        val port = call.getInt("port") ?: 0
        val protocol = (call.getString("protocol") ?: "none").lowercase(Locale.US)
        val username = call.getString("username") ?: ""
        val password = call.getString("password") ?: ""

        Thread {
            try {
                val url = java.net.URL(
                    "http://ip-api.com/json/?fields=status,message,country,countryCode,city,timezone,lat,lon,query,isp",
                )
                val proxy: java.net.Proxy = when (protocol) {
                    "socks5", "socks4" -> java.net.Proxy(
                        java.net.Proxy.Type.SOCKS,
                        InetSocketAddress(host, port),
                    )
                    "http", "https" -> java.net.Proxy(
                        java.net.Proxy.Type.HTTP,
                        InetSocketAddress(host, port),
                    )
                    else -> java.net.Proxy.NO_PROXY
                }
                if (username.isNotEmpty()) {
                    java.net.Authenticator.setDefault(
                        object : java.net.Authenticator() {
                            override fun getPasswordAuthentication(): java.net.PasswordAuthentication =
                                java.net.PasswordAuthentication(username, password.toCharArray())
                        },
                    )
                }
                val connection = url.openConnection(proxy) as java.net.HttpURLConnection
                connection.connectTimeout = 10000
                connection.readTimeout = 10000
                connection.setRequestProperty("User-Agent", "MultiLoginBrowser/1.0")
                val code = connection.responseCode
                if (code != 200) {
                    call.resolve(
                        JSObject().put("ok", false)
                            .put("message", "Geo lookup failed (HTTP $code)."),
                    )
                    return@Thread
                }
                val body = connection.inputStream.bufferedReader().use { it.readText() }
                val json = JSONObject(body)
                if (!json.optString("status").equals("success", ignoreCase = true)) {
                    call.resolve(
                        JSObject().put("ok", false)
                            .put("message", json.optString("message", "Geo lookup failed.")),
                    )
                    return@Thread
                }
                call.resolve(
                    JSObject()
                        .put("ok", true)
                        .put("countryCode", json.optString("countryCode"))
                        .put("countryName", json.optString("country"))
                        .put("city", json.optString("city"))
                        .put("timezone", json.optString("timezone"))
                        .put("latitude", json.optDouble("lat", 0.0))
                        .put("longitude", json.optDouble("lon", 0.0))
                        .put("query", json.optString("query"))
                        .put("isp", json.optString("isp")),
                )
            } catch (e: Exception) {
                call.resolve(
                    JSObject().put("ok", false)
                        .put("message", "Exit-country lookup failed: ${e.message ?: e.javaClass.simpleName}"),
                )
            }
        }.start()
    }
}
