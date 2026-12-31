import type { Fingerprint, ProfileCountry } from '../types';

/**
 * Builds the deterministic JavaScript injected at document-start into every
 * profile browser session (via WebViewCompat.addDocumentStartJavaScript).
 *
 * Everything is derived from the profile's Fingerprint + seed, so the same
 * profile always presents the same canvas/audio/WebGL noise. Every override
 * is wrapped in try/catch: a page must never break because one API could
 * not be redefined.
 */
export function buildSpoofScript(fp: Fingerprint, country?: ProfileCountry): string {
  // Country identity wins over the fingerprint mirror when provided, so
  // timezone/languages/geolocation always agree with the profile country
  // even for profiles created before the country feature existed.
  const languages = country?.languages?.length ? country.languages : fp.languages;
  const cfg = {
    userAgent: fp.userAgent,
    platform: fp.platform,
    hardwareConcurrency: fp.hardwareConcurrency,
    deviceMemory: fp.deviceMemory,
    languages,
    language: languages[0] ?? 'en-US',
    screenWidth: fp.screenWidth,
    screenHeight: fp.screenHeight,
    availWidth: fp.availWidth,
    availHeight: fp.availHeight,
    colorDepth: fp.colorDepth,
    devicePixelRatio: fp.devicePixelRatio,
    webglVendor: fp.webglVendor,
    webglRenderer: fp.webglRenderer,
    timezone: country?.timezone ?? fp.timezone,
    timezoneOffset: country?.timezoneOffset ?? null,
    latitude: country?.latitude ?? null,
    longitude: country?.longitude ?? null,
    accuracy: country?.accuracy ?? null,
    seed: fp.seed >>> 0,
    maxTouchPoints: fp.maxTouchPoints,
    isMobile: fp.os === 'android-mobile',
  };

  return `
(function () {
  'use strict';
  var CFG = ${JSON.stringify(cfg)};

  function define(obj, prop, value) {
    try {
      Object.defineProperty(obj, prop, {
        get: function () { return value; },
        set: undefined,
        configurable: true,
        enumerable: true
      });
      return true;
    } catch (e) { return false; }
  }
  function patch(obj, name, fn) {
    try {
      if (!obj || typeof obj[name] !== 'function') return false;
      var orig = obj[name];
      try { Object.defineProperty(obj, name, { value: fn(orig), writable: true, configurable: true }); }
      catch (e) { obj[name] = fn(orig); }
      return true;
    } catch (e) { return false; }
  }
  // Deterministic PRNG (mulberry32) re-seeded from the profile seed.
  function rng32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------------- navigator ---------------- */
  try {
    var nav = window.navigator;
    var appVersion = CFG.userAgent.replace(/^Mozilla\\//, '');
    define(nav, 'userAgent', CFG.userAgent);
    define(nav, 'appVersion', appVersion);
    define(nav, 'platform', CFG.platform);
    define(nav, 'hardwareConcurrency', CFG.hardwareConcurrency);
    define(nav, 'deviceMemory', CFG.deviceMemory);
    define(nav, 'maxTouchPoints', CFG.maxTouchPoints);
    define(nav, 'webdriver', false);
    define(nav, 'vendor', 'Google Inc.');
    var langs = CFG.languages.slice();
    try { Object.freeze(langs); } catch (e) {}
    define(nav, 'languages', langs);
    define(nav, 'language', CFG.language);
    // User-Agent Client Hints: keep them consistent with the spoofed UA so
    // the real Android platform does not leak through getHighEntropyValues().
    if (!('userAgentData' in nav) || true) {
      var uaData = {
        brands: [
          { brand: 'Chromium', version: '124' },
          { brand: 'Google Chrome', version: '124' },
          { brand: 'Not-A.Brand', version: '99' }
        ],
        mobile: CFG.isMobile,
        platform: CFG.isMobile ? 'Android' : (CFG.platform === 'MacIntel' ? 'macOS' : 'Windows'),
        getHighEntropyValues: function (hints) {
          var v = {};
          (hints || []).forEach(function (h) {
            if (h === 'platform') v.platform = CFG.isMobile ? 'Android' : (CFG.platform === 'MacIntel' ? 'macOS' : 'Windows');
            else if (h === 'mobile') v.mobile = CFG.isMobile;
            else if (h === 'model') v.model = CFG.isMobile ? 'Pixel 8' : '';
            else if (h === 'platformVersion') v.platformVersion = CFG.isMobile ? '14.0.0' : '19.0.0';
            else if (h === 'architecture') v.architecture = CFG.isMobile ? '' : 'x86';
            else if (h === 'bitness') v.bitness = CFG.isMobile ? '' : '64';
            else if (h === 'fullVersionList') v.fullVersionList = this.brands.map(function (b) { return { brand: b.brand, version: b.version + '.0.0.0' }; });
            else if (h === 'uaFullVersion') v.uaFullVersion = '124.0.0.0';
          }.bind(uaData));
          return Promise.resolve(v);
        },
        toJSON: function () { return { brands: this.brands, mobile: this.mobile, platform: this.platform }; }
      };
      define(nav, 'userAgentData', uaData);
    }
  } catch (e) {}

  /* ---------------- screen ---------------- */
  try {
    define(window.screen, 'width', CFG.screenWidth);
    define(window.screen, 'height', CFG.screenHeight);
    define(window.screen, 'availWidth', CFG.availWidth);
    define(window.screen, 'availHeight', CFG.availHeight);
    define(window.screen, 'colorDepth', CFG.colorDepth);
    define(window.screen, 'pixelDepth', CFG.colorDepth);
    define(window, 'devicePixelRatio', CFG.devicePixelRatio);
  } catch (e) {}

  /* ---------------- timezone ---------------- */
  try {
    var OrigDTF = window.Intl && window.Intl.DateTimeFormat;
    if (OrigDTF) {
      var WrappedDTF = function (locales, options) {
        var opts = {};
        if (options) { for (var k in options) { if (Object.prototype.hasOwnProperty.call(options, k)) opts[k] = options[k]; } }
        if (!opts.timeZone) opts.timeZone = CFG.timezone;
        return new OrigDTF(locales, opts);
      };
      WrappedDTF.prototype = OrigDTF.prototype;
      WrappedDTF.supportedLocalesOf = function () { return OrigDTF.supportedLocalesOf.apply(OrigDTF, arguments); };
      window.Intl.DateTimeFormat = WrappedDTF;
    }
    // getTimezoneOffset consistent with CFG.timezone for "now".
    var origOffset = Date.prototype.getTimezoneOffset;
    function offsetFor(tz, date) {
      try {
        var dtf = new OrigDTF('en-US', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
        var parts = {};
        dtf.formatToParts(date).forEach(function (p) { parts[p.type] = p.value; });
        var asUTC = Date.UTC(+parts.year, (+parts.month) - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
        return Math.round((asUTC - date.getTime()) / 60000) * -1;
      } catch (e) { return origOffset.call(date); }
    }
    patch(Date.prototype, 'getTimezoneOffset', function (orig) {
      return function () { return offsetFor(CFG.timezone, this); };
    });
  } catch (e) {}

  /* ---------------- geolocation (profile country) ---------------- */
  try {
    if (CFG.latitude !== null && CFG.longitude !== null && navigator.geolocation) {
      var makePosition = function () {
        return {
          coords: {
            latitude: CFG.latitude,
            longitude: CFG.longitude,
            accuracy: CFG.accuracy || 10000,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
            toJSON: function () {
              return {
                latitude: this.latitude, longitude: this.longitude,
                accuracy: this.accuracy, altitude: this.altitude,
                altitudeAccuracy: this.altitudeAccuracy, heading: this.heading,
                speed: this.speed
              };
            }
          },
          timestamp: Date.now()
        };
      };
      var geo = navigator.geolocation;
      var geoError = function () {
        var err = new Error('Position unavailable');
        err.code = 2; err.PERMISSION_DENIED = 1; err.POSITION_UNAVAILABLE = 2; err.TIMEOUT = 3;
        return err;
      };
      patch(geo, 'getCurrentPosition', function () {
        return function (success, error, options) {
          if (typeof success === 'function') setTimeout(function () { success(makePosition()); }, 0);
          else if (typeof error === 'function') setTimeout(function () { error(geoError()); }, 0);
        };
      });
      patch(geo, 'watchPosition', function () {
        var watchId = 1;
        return function (success, error, options) {
          if (typeof success === 'function') setTimeout(function () { success(makePosition()); }, 0);
          return ++watchId;
        };
      });
      patch(geo, 'clearWatch', function () {
        return function () {};
      });
    }
  } catch (e) {}

  /* ---------------- canvas noise ---------------- */
  try {
    var canvasRng = rng32(CFG.seed ^ 0x9E3779B9);
    var noiseByte = function () { return Math.floor(canvasRng() * 3) - 1; }; // -1..1

    patch(window.HTMLCanvasElement && HTMLCanvasElement.prototype, 'getContext', function (origGetContext) {
      return function () {
        var ctx = origGetContext.apply(this, arguments);
        try {
          if (ctx && (ctx instanceof CanvasRenderingContext2D) && !ctx.__mpNoisePatched) {
            ctx.__mpNoisePatched = true;
            patch(ctx, 'getImageData', function (origGetImageData) {
              return function () {
                var img = origGetImageData.apply(this, arguments);
                try {
                  var d = img.data;
                  var r = rng32(CFG.seed + d.length);
                  for (var i = 0; i < d.length; i += 997) {
                    d[i] = Math.max(0, Math.min(255, d[i] + (Math.floor(r() * 3) - 1)));
                  }
                } catch (e) {}
                return img;
              };
            });
          }
        } catch (e) {}
        return ctx;
      };
    });

    // Patch at the prototype level too, so contexts obtained before the
    // getContext wrapper runs are still covered.
    try {
      if (window.CanvasRenderingContext2D) {
        patch(CanvasRenderingContext2D.prototype, 'getImageData', function (orig) {
          return function () {
            var img = orig.apply(this, arguments);
            try {
              var d = img.data;
              var r = rng32(CFG.seed + d.length);
              for (var i = 0; i < d.length; i += 997) {
                d[i] = Math.max(0, Math.min(255, d[i] + (Math.floor(r() * 3) - 1)));
              }
            } catch (e) {}
            return img;
          };
        });
      }
    } catch (e) {}

    patch(window.HTMLCanvasElement && HTMLCanvasElement.prototype, 'toDataURL', function (origToDataURL) {
      return function () {
        try {
          var copy = document.createElement('canvas');
          copy.width = this.width; copy.height = this.height;
          var cctx = copy.getContext('2d');
          if (cctx) {
            cctx.drawImage(this, 0, 0);
            try {
              var img = cctx.getImageData(0, 0, copy.width, copy.height);
              var d = img.data;
              var r = rng32(CFG.seed + copy.width * 31 + copy.height);
              for (var i = 0; i < d.length; i += 997) {
                d[i] = Math.max(0, Math.min(255, d[i] + (Math.floor(r() * 3) - 1)));
              }
              cctx.putImageData(img, 0, 0);
            } catch (e) {}
            return origToDataURL.apply(copy, arguments);
          }
        } catch (e) {}
        return origToDataURL.apply(this, arguments);
      };
    });

    patch(window.HTMLCanvasElement && HTMLCanvasElement.prototype, 'toBlob', function (origToBlob) {
      return function (cb) {
        var self = this;
        try {
          var copy = document.createElement('canvas');
          copy.width = self.width; copy.height = self.height;
          var cctx = copy.getContext('2d');
          if (cctx) {
            cctx.drawImage(self, 0, 0);
            try {
              var img = cctx.getImageData(0, 0, copy.width, copy.height);
              var d = img.data;
              var r = rng32(CFG.seed + copy.width * 17 + copy.height);
              for (var i = 0; i < d.length; i += 997) {
                d[i] = Math.max(0, Math.min(255, d[i] + (Math.floor(r() * 3) - 1)));
              }
              cctx.putImageData(img, 0, 0);
            } catch (e) {}
            return origToBlob.call(copy, cb, arguments[1], arguments[2]);
          }
        } catch (e) {}
        return origToBlob.call(self, cb, arguments[1], arguments[2]);
      };
    });
  } catch (e) {}

  /* ---------------- WebGL vendor/renderer ---------------- */
  try {
    var UNMASKED_VENDOR = 37445;   // UNMASKED_VENDOR_WEBGL
    var UNMASKED_RENDERER = 37446; // UNMASKED_RENDERER_WEBGL
    function patchGL(proto) {
      if (!proto) return;
      patch(proto, 'getParameter', function (orig) {
        return function (pname) {
          if (pname === UNMASKED_VENDOR) return CFG.webglVendor;
          if (pname === UNMASKED_RENDERER) return CFG.webglRenderer;
          return orig.apply(this, arguments);
        };
      });
      patch(proto, 'getExtension', function (orig) {
        return function (name) {
          var ext = orig.apply(this, arguments);
          if (ext && name === 'WEBGL_debug_renderer_info') {
            try {
              var origExtGet = ext.getParameter ? ext.getParameter.bind(ext) : null;
              if (origExtGet) {
                ext.getParameter = function (p) {
                  if (p === UNMASKED_VENDOR) return CFG.webglVendor;
                  if (p === UNMASKED_RENDERER) return CFG.webglRenderer;
                  return origExtGet(p);
                };
              }
            } catch (e) {}
          }
          return ext;
        };
      });
    }
    patchGL(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
    patchGL(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);
  } catch (e) {}

  /* ---------------- audio noise ---------------- */
  try {
    patch(window.AudioBuffer && AudioBuffer.prototype, 'getChannelData', function (orig) {
      return function () {
        var data = orig.apply(this, arguments);
        try {
          var r = rng32(CFG.seed ^ (data.length & 0xffff));
          for (var i = 0; i < data.length; i += 997) {
            var v = data[i] + (r() - 0.5) * 2e-6;
            data[i] = v;
          }
        } catch (e) {}
        return data;
      };
    });
    if (window.AnalyserNode && AnalyserNode.prototype) {
      patch(AnalyserNode.prototype, 'getFloatFrequencyData', function (orig) {
        return function (arr) {
          var res = orig.apply(this, arguments);
          try {
            var r = rng32(CFG.seed ^ 0x51AB);
            for (var i = 0; i < arr.length; i += 997) { arr[i] = arr[i] + (r() - 0.5) * 1e-4; }
          } catch (e) {}
          return res;
        };
      });
    }
  } catch (e) {}

  /* ---------------- WebRTC leak protection ---------------- */
  try {
    var OrigRTC = window.RTCPeerConnection || window.webkitRTCPeerConnection;
    if (OrigRTC) {
      var PRIVATE_RE = /(\\.local|192\\.168\\.|10\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.|169\\.254\\.|fd[0-9a-f]{2}:|fe80:)/i;
      function isPrivateCandidateString(s) {
        if (!s) return false;
        if (PRIVATE_RE.test(s)) return true;
        // srflx/relay candidates are fine; bare "host" candidates carrying a
        // private or mDNS address are the leak we must drop.
        return s.indexOf(' host ') !== -1 && PRIVATE_RE.test(s);
      }
      function scrubSdp(sdp) {
        if (typeof sdp !== 'string') return sdp;
        return sdp.split('\\r\\n').filter(function (line) {
          if (line.indexOf('a=candidate:') === 0) return !isPrivateCandidateString(line);
          if (line.indexOf('a=end-of-candidates') === 0) return true;
          return true;
        }).join('\\r\\n');
      }
      function WrappedRTCPeerConnection(config, constraints) {
        var cfg = config || {};
        // Never hand the page a config that would force a direct host
        // candidate; relay preference keeps the real IP hidden.
        try {
          cfg = Object.assign({}, cfg);
          cfg.iceTransportPolicy = 'relay';
          if (!cfg.iceServers || !cfg.iceServers.length) {
            // Keep the caller's servers if present; an empty list under the
            // 'relay' policy simply yields no host candidates.
          }
        } catch (e) {}
        var pc = new OrigRTC(cfg, constraints);

        // Filter icecandidate events delivered via addEventListener.
        var origAdd = pc.addEventListener.bind(pc);
        pc.addEventListener = function (type, listener, options) {
          if (type !== 'icecandidate' || typeof listener !== 'function') {
            return origAdd(type, listener, options);
          }
          var wrapped = function (event) {
            try {
              if (event && event.candidate && event.candidate.candidate && isPrivateCandidateString(event.candidate.candidate)) return;
            } catch (e) {}
            listener.call(this, event);
          };
          wrapped.__orig = listener;
          return origAdd(type, wrapped, options);
        };

        ['createOffer', 'createAnswer'].forEach(function (m) {
          if (typeof pc[m] === 'function') {
            var origM = pc[m].bind(pc);
            pc[m] = function () {
              var result = origM.apply(null, arguments);
              if (result && typeof result.then === 'function') {
                return result.then(function (desc) {
                  try { if (desc && desc.sdp) desc.sdp = scrubSdp(desc.sdp); } catch (e) {}
                  return desc;
                });
              }
              try { if (result && result.sdp) result.sdp = scrubSdp(result.sdp); } catch (e) {}
              return result;
            };
          }
        });
        if (typeof pc.setLocalDescription === 'function') {
          var origSet = pc.setLocalDescription.bind(pc);
          pc.setLocalDescription = function (desc) {
            try { if (desc && desc.sdp) desc.sdp = scrubSdp(desc.sdp); } catch (e) {}
            return origSet.apply(null, arguments);
          };
        }
        return pc;
      }
      WrappedRTCPeerConnection.prototype = OrigRTC.prototype;
      window.RTCPeerConnection = WrappedRTCPeerConnection;
      if (window.webkitRTCPeerConnection) window.webkitRTCPeerConnection = WrappedRTCPeerConnection;
    }
  } catch (e) {}
})();
`;
}
