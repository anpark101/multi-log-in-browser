package com.multiprofile.antidetect

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        // Register the custom anti-detect plugin before the bridge is
        // created (Capacitor requires registration prior to super.onCreate).
        registerPlugin(AntiDetectBrowserPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
