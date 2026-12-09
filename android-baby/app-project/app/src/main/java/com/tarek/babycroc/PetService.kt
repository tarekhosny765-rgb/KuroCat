package com.tarek.babycroc

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

class PetService : Service() {

    companion object {
        const val ACTION_STOP = "com.tarek.babycroc.STOP"
        const val ACTION_UPDATE = "com.tarek.babycroc.UPDATE"
        const val ACTION_BABY = "com.tarek.babycroc.BABY"
        const val ACTION_PHOTOS = "com.tarek.babycroc.PHOTOS"
        const val ACTION_RELOAD = "com.tarek.babycroc.RELOAD"
        const val PREFS = "pet"
        const val CHANNEL = "pet"
        // Shape of the pet scene (matches VW/VH in pet.ts)
        const val ASPECT = 320f / 264f
        @Volatile var running = false
    }

    private lateinit var wm: WindowManager
    private var web: WebView? = null
    private lateinit var lp: WindowManager.LayoutParams
    private val main = android.os.Handler(android.os.Looper.getMainLooper())
    private var pageReady = false
    private var usingUpdate = false
    private var loadSeq = 0

    /** Looks for a new version on the Drive folder now and then (first after 20 s, then every 6 h). */
    private val updateCheck = object : Runnable {
        override fun run() {
            Thread {
                if (Updater.check(this@PetService)) main.post { reloadPage() }
            }.start()
            main.postDelayed(this, 6 * 3600 * 1000L)
        }
    }

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val w = web ?: return
            if (i.action == Intent.ACTION_SCREEN_OFF) { w.onPause(); w.pauseTimers() }
            else if (i.action == Intent.ACTION_SCREEN_ON || i.action == Intent.ACTION_USER_PRESENT) { w.resumeTimers(); w.onResume() }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        startAsForeground()
        addPetWindow()
        main.postDelayed(updateCheck, 20_000)
        val f = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF); addAction(Intent.ACTION_SCREEN_ON); addAction(Intent.ACTION_USER_PRESENT)
        }
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(screenReceiver, f, Context.RECEIVER_NOT_EXPORTED)
        else registerReceiver(screenReceiver, f)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { stopSelf(); return START_NOT_STICKY }
            ACTION_UPDATE -> applySettings()
            ACTION_PHOTOS -> sendPhotos()
            ACTION_RELOAD -> reloadPage()
            ACTION_BABY -> {
                val a = intent.getStringExtra("a")?.filter { it.isLetter() } ?: ""
                if (a.isNotEmpty()) web?.evaluateJavascript("babyAction('$a')", null)
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        main.removeCallbacksAndMessages(null)
        try { unregisterReceiver(screenReceiver) } catch (_: Exception) {}
        web?.let { try { wm.removeView(it) } catch (_: Exception) {}; it.destroy() }
        web = null
        super.onDestroy()
    }

    private fun startAsForeground() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "مازن على الشاشة", NotificationManager.IMPORTANCE_MIN))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, PetService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("مازن والتمساح شغالين")
            .setContentText("اضغط هنا للإعدادات")
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "إخفاء", stop).build())
            .setOngoing(true)
            .build()
        val mic = earsWanted()
        if (Build.VERSION.SDK_INT >= 34) {
            var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            if (mic) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            startForeground(7, n, type)
        } else if (Build.VERSION.SDK_INT >= 30) {
            startForeground(7, n, if (mic) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
        } else startForeground(7, n)
    }

    private fun earsWanted(): Boolean =
        getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean("ears", false) &&
            checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED

    private fun sizePx(): Pair<Int, Int> {
        val p = getSharedPreferences(PREFS, MODE_PRIVATE)
        val dp = p.getInt("size", 170)
        val w = (dp * resources.displayMetrics.density).roundToInt()
        return w to (w * ASPECT).roundToInt()
    }

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    private fun addPetWindow() {
        val p = getSharedPreferences(PREFS, MODE_PRIVATE)
        val (w, h) = sizePx()
        val dm = resources.displayMetrics
        lp = WindowManager.LayoutParams(
            w, h,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = p.getInt("x", dm.widthPixels - w - (12 * dm.density).toInt())
            y = p.getInt("y", (dm.heightPixels * 0.55f).toInt())
        }
        val v = WebView(this)
        v.setBackgroundColor(Color.TRANSPARENT)
        v.settings.javaScriptEnabled = true
        v.settings.mediaPlaybackRequiresUserGesture = false
        v.settings.allowFileAccess = true
        v.settings.domStorageEnabled = true
        v.isVerticalScrollBarEnabled = false
        v.isHorizontalScrollBarEnabled = false
        v.overScrollMode = WebView.OVER_SCROLL_NEVER
        v.addJavascriptInterface(object {
            @JavascriptInterface fun ready() { v.post { pageReady = true; applySettings(); sendPhotos() } }
        }, "AndroidPet")
        v.webChromeClient = object : android.webkit.WebChromeClient() {
            override fun onPermissionRequest(request: android.webkit.PermissionRequest) {
                if (earsWanted() && request.resources.contains(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.grant(arrayOf(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else request.deny()
            }
        }
        v.setOnTouchListener(TouchHandler())
        web = v
        loadPage()
        wm.addView(v, lp)
    }

    /** Built-in pet, or the newest one downloaded from Drive (falls back if it does not start). */
    private fun loadPage() {
        val v = web ?: return
        pageReady = false
        val seq = ++loadSeq
        val upd = Updater.activeFile(this)
        usingUpdate = upd != null
        if (upd == null) {
            v.loadUrl("file:///android_asset/index.html")
        } else {
            val html = assets.open("index.html").bufferedReader().readText()
                .replace("""<script src="spec.js"></script><script src="pet.js"></script>""",
                    """<script src="${android.net.Uri.fromFile(upd)}"></script>""")
            v.loadDataWithBaseURL("file:///android_asset/", html, "text/html", "utf-8", null)
            val pm = getSystemService(POWER_SERVICE) as android.os.PowerManager
            // give up on the update only after 40 s of screen-on time without the pet starting
            val watchdog = object : Runnable {
                var onTicks = 0
                override fun run() {
                    if (seq != loadSeq || pageReady || web !== v) return
                    if (pm.isInteractive) onTicks++ else onTicks = 0
                    if (onTicks < 4) { main.postDelayed(this, 10_000); return }
                    Updater.markBad(this@PetService); loadPage()
                }
            }
            main.postDelayed(watchdog, 10_000)
        }
    }

    private fun reloadPage() {
        if (web == null) return
        loadPage()
    }

    private fun sendPhotos() {
        if (!pageReady) return
        web?.evaluateJavascript("window.setExtraPhotos && setExtraPhotos(${Photos.jsList(this)})", null)
    }

    private fun applySettings() {
        val v = web ?: return
        val p = getSharedPreferences(PREFS, MODE_PRIVATE)
        val (w, h) = sizePx()
        if (lp.width != w || lp.height != h) {
            lp.width = w; lp.height = h
            try { wm.updateViewLayout(v, lp) } catch (_: Exception) {}
        }
        v.evaluateJavascript("setVolume(${p.getInt("volume", 100) / 100f})", null)
        v.evaluateJavascript("setEars(${earsWanted()})", null)
    }

    private fun js(kind: String, nx: Float, ny: Float, vx: Float = 0f) {
        web?.evaluateJavascript("touch('$kind',$nx,$ny,$vx)", null)
    }

    /** Head = stroke to pet / tap to babble. Anywhere else = drag the pet around; shaking it makes him cry. */
    private inner class TouchHandler : android.view.View.OnTouchListener {
        private var downRawX = 0f; private var downRawY = 0f
        private var startX = 0; private var startY = 0
        private var downAt = 0L
        private var petMode = false
        private var moved = false
        private var lastRawX = 0f; private var lastT = 0L
        private var dirX = 0; private var dirY = 0
        private val turns = ArrayDeque<Long>()
        private var lastShake = 0L
        private var anchorX = 0f; private var anchorY = 0f
        private val longPress = Runnable {
            if (!moved) {
                startActivity(Intent(this@PetService, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                longFired = true
            }
        }
        private var longFired = false

        override fun onTouch(view: android.view.View, e: MotionEvent): Boolean {
            val nx = e.x / view.width
            val ny = e.y / view.height
            val slop = 10 * resources.displayMetrics.density
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = e.rawX; downRawY = e.rawY; startX = lp.x; startY = lp.y
                    downAt = SystemClock.uptimeMillis(); moved = false
                    petMode = nx in 0.27f..0.79f && ny < 0.60f
                    lastRawX = e.rawX; lastT = downAt; dirX = 0; dirY = 0; turns.clear()
                    anchorX = e.rawX; anchorY = e.rawY
                    longFired = false
                    view.postDelayed(longPress, 700)
                    js("down", nx, ny)
                }
                MotionEvent.ACTION_MOVE -> {
                    if (!moved && hypot(e.rawX - downRawX, e.rawY - downRawY) > slop) { moved = true; view.removeCallbacks(longPress) }
                    if (!moved) return true
                    if (petMode) {
                        js("pet", nx, ny)
                    } else {
                        val dm = resources.displayMetrics
                        lp.x = (startX + (e.rawX - downRawX)).toInt().coerceIn(-lp.width / 3, dm.widthPixels - lp.width * 2 / 3)
                        lp.y = (startY + (e.rawY - downRawY)).toInt().coerceIn(0, dm.heightPixels - lp.height / 2)
                        try { wm.updateViewLayout(view, lp) } catch (_: Exception) {}
                        val now = SystemClock.uptimeMillis()
                        val vx = if (now > lastT) (e.rawX - lastRawX) * 1000f / (now - lastT) else 0f
                        lastRawX = e.rawX; lastT = now
                        detectShake(e.rawX, e.rawY, now)
                        js("drag", nx, ny, vx)
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    view.removeCallbacks(longPress)
                    val quick = SystemClock.uptimeMillis() - downAt < 450
                    if (!moved && quick && !longFired && e.actionMasked == MotionEvent.ACTION_UP) js("tap", nx, ny)
                    js("up", nx, ny)
                    if (!petMode && moved) {
                        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putInt("x", lp.x).putInt("y", lp.y).apply()
                    }
                }
            }
            return true
        }

        /** A shake = the drag direction flips back and forth several times within ~1.3 s. */
        private fun detectShake(rx: Float, ry: Float, now: Long) {
            val minStep = 28 * resources.displayMetrics.density
            val dx = rx - anchorX; val dy = ry - anchorY
            if (abs(dx) > minStep) {
                val d = if (dx > 0) 1 else -1
                if (dirX != 0 && d != dirX) turns.addLast(now)
                dirX = d; anchorX = rx
            }
            if (abs(dy) > minStep) {
                val d = if (dy > 0) 1 else -1
                if (dirY != 0 && d != dirY) turns.addLast(now)
                dirY = d; anchorY = ry
            }
            while (turns.isNotEmpty() && now - turns.first() > 1300) turns.removeFirst()
            if (turns.size >= 3 && now - lastShake > 1500) {
                lastShake = now; turns.clear()
                js("shake", 0.5f, 0.5f)
            }
        }
    }
}
