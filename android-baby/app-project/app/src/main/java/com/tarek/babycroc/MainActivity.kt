package com.tarek.babycroc

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.GridLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import java.time.Duration
import java.time.ZoneId
import java.time.ZonedDateTime

class MainActivity : Activity() {

    private lateinit var toggle: Button
    private lateinit var status: TextView
    private lateinit var ageText: TextView
    private var wantStart = false
    private val ui = Handler(Looper.getMainLooper())
    private val born: ZonedDateTime = ZonedDateTime.of(2026, 6, 26, 7, 56, 0, 0, ZoneId.of("Asia/Yekaterinburg"))

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun pill(color: String, radius: Int = 26) = GradientDrawable().apply {
        cornerRadius = dp(radius).toFloat(); setColor(Color.parseColor(color))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#E8F5E9")
        val prefs = getSharedPreferences(PetService.PREFS, MODE_PRIVATE)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(20), dp(24), dp(20), dp(28))
            setBackgroundColor(Color.parseColor("#E8F5E9"))
            gravity = Gravity.CENTER_HORIZONTAL
        }
        root.addView(ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams(dp(110), dp(110))
        })
        root.addView(TextView(this).apply {
            text = "مازن والتمساح"
            textSize = 28f; setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#2E7D32")); gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, dp(2))
        })
        ageText = TextView(this).apply {
            textSize = 17f; gravity = Gravity.CENTER; setTextColor(Color.parseColor("#5D4037"))
            setPadding(dp(8), dp(4), dp(8), dp(10))
        }
        root.addView(ageText)
        status = TextView(this).apply {
            textSize = 15f; gravity = Gravity.CENTER; setTextColor(Color.DKGRAY)
            setPadding(0, 0, 0, dp(12))
        }
        root.addView(status)

        toggle = Button(this).apply {
            textSize = 21f; setTextColor(Color.WHITE); isAllCaps = false
            background = pill("#43A047", 30)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(64))
            setOnClickListener { onToggle() }
        }
        root.addView(toggle)

        // big buttons: things to do with Mazen
        root.addView(TextView(this).apply {
            text = "العب مع مازن"
            textSize = 20f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.parseColor("#2E7D32"))
            setPadding(0, dp(22), 0, dp(8))
        })
        val grid = GridLayout(this).apply { columnCount = 2; layoutDirection = View.LAYOUT_DIRECTION_RTL }
        val actions = listOf(
            "bottle" to "🍼 رضّعه",
            "biscuit" to "🍪 بسكوتة",
            "rattle" to "🪇 الشخشيخة",
            "ball" to "⚽ الكورة",
            "photos" to "📷 صوره",
            "age" to "🎂 عمره",
            "stats" to "📊 عمل إيه النهارده",
            "papa" to "🗣️ يقول بابا",
            "prayer" to "🕌 مواعيد الصلاة",
            "weather" to "🌤️ الجو",
        )
        for ((id, label) in actions) {
            grid.addView(Button(this).apply {
                text = label; textSize = 19f; isAllCaps = false; setTextColor(Color.parseColor("#1B5E20"))
                background = pill("#C8E6C9", 22)
                layoutParams = GridLayout.LayoutParams(
                    GridLayout.spec(GridLayout.UNDEFINED, 1f), GridLayout.spec(GridLayout.UNDEFINED, 1f)
                ).apply { width = 0; height = dp(68); setMargins(dp(5), dp(5), dp(5), dp(5)) }
                setOnClickListener { babyAction(id) }
            })
        }
        root.addView(grid, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))

        // photos from this phone
        root.addView(TextView(this).apply {
            text = "صور من موبايلك"
            textSize = 20f; setTypeface(typeface, Typeface.BOLD); setTextColor(Color.parseColor("#2E7D32"))
            setPadding(0, dp(22), 0, dp(4))
        })
        photoInfo = TextView(this).apply { textSize = 15f; setTextColor(Color.DKGRAY); setPadding(0, 0, 0, dp(6)) }
        root.addView(photoInfo)
        root.addView(Button(this).apply {
            text = "➕ ضيفي صور لمازن"; textSize = 19f; isAllCaps = false; setTextColor(Color.WHITE)
            background = pill("#43A047", 22)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(60))
            setOnClickListener {
                val i = Intent(Intent.ACTION_GET_CONTENT).setType("image/*")
                    .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                startActivityForResult(Intent.createChooser(i, "اختاري صور مازن"), PICK)
            }
        })
        root.addView(Button(this).apply {
            text = "🗑️ امسحي الصور اللي ضفتيها"; textSize = 16f; isAllCaps = false; setTextColor(Color.parseColor("#B71C1C"))
            background = pill("#FFEBEE", 22)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52)).apply { topMargin = dp(8) }
            setOnClickListener {
                if (Photos.list(this@MainActivity).isEmpty()) return@setOnClickListener
                android.app.AlertDialog.Builder(this@MainActivity)
                    .setMessage("تمسحي كل الصور اللي ضفتيها من الموبايل؟ صور مازن الأصلية هتفضل زي ما هي.")
                    .setPositiveButton("أيوه امسحي") { _, _ -> Photos.clear(this@MainActivity); photosChanged() }
                    .setNegativeButton("لأ", null)
                    .show()
            }
        })

        // hearing his name
        val ears = Switch(this).apply {
            text = "👂 يلتفت لما ينادوه «مازن» أو «ميزو»"
            textSize = 17f; setTextColor(Color.BLACK)
            isChecked = prefs.getBoolean("ears", false) &&
                checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            setPadding(0, dp(22), 0, dp(4))
            setOnCheckedChangeListener { sw, on ->
                if (on && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    sw.isChecked = false
                    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 5)
                    return@setOnCheckedChangeListener
                }
                prefs.edit().putBoolean("ears", on).apply()
                restartIfRunning()
            }
        }
        earsSwitch = ears
        root.addView(ears, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        root.addView(TextView(this).apply {
            text = "الميكروفون بيشتغل على الموبايل بس، ومفيش أي حاجة بتتسجل أو بتتبعت."
            textSize = 13f; setTextColor(Color.GRAY)
        })

        fun slider(title: String, key: String, def: Int, min: Int, max: Int) {
            val label = TextView(this).apply { textSize = 17f; setTextColor(Color.BLACK); setPadding(0, dp(18), 0, dp(2)) }
            fun upd(v: Int) { label.text = "$title: $v" }
            upd(prefs.getInt(key, def))
            root.addView(label)
            root.addView(SeekBar(this).apply {
                this.max = max - min
                progress = prefs.getInt(key, def) - min
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(44))
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(s: SeekBar, p: Int, fromUser: Boolean) {
                        upd(p + min)
                        prefs.edit().putInt(key, p + min).apply()
                        if (PetService.running) startService(Intent(this@MainActivity, PetService::class.java).setAction(PetService.ACTION_UPDATE))
                    }
                    override fun onStartTrackingTouch(s: SeekBar) {}
                    override fun onStopTrackingTouch(s: SeekBar) {}
                })
            })
        }
        slider("الحجم", "size", 170, 110, 320)
        slider("الصوت", "volume", 100, 0, 100)

        root.addView(TextView(this).apply {
            textSize = 16f; setTextColor(Color.parseColor("#33691E")); setPadding(0, dp(20), 0, 0)
            setLineSpacing(0f, 1.25f)
            text = "إزاي تلعبي معاه:\n" +
                "• دوسي على وشه: يعمل صوته ويضم شفايفه\n" +
                "• امسحي على راسه بصباعك: يضحك\n" +
                "• امسكيه من جسمه وحركيه: يتنقل في الشاشة\n" +
                "• هزيه بسرعة: يعيط والتمساح يزعل\n" +
                "• دوسي على الكيبورد: يدوس الزرار\n" +
                "• سيبيه شوية: ياخد السكاتة وبعدين ينام\n" +
                "• سيبي صباعك جنب بق التمساح: يهزر ويعضه\n" +
                "• دوسة طويلة على مازن: تفتح الصفحة دي"
        })

        // version + manual update check
        versionText = TextView(this).apply {
            textSize = 13f; setTextColor(Color.GRAY); gravity = Gravity.CENTER; setPadding(0, dp(24), 0, dp(4))
        }
        root.addView(versionText)
        root.addView(Button(this).apply {
            text = "🔄 دوري على تحديث"; textSize = 15f; isAllCaps = false; setTextColor(Color.parseColor("#1B5E20"))
            background = pill("#C8E6C9", 22)
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, dp(48)).apply { gravity = Gravity.CENTER_HORIZONTAL }
            setPadding(dp(18), 0, dp(18), 0)
            setOnClickListener { b ->
                b.isEnabled = false
                versionText.text = "بيدور على تحديث…"
                Thread {
                    val got = Updater.check(this@MainActivity)
                    ui.post {
                        b.isEnabled = true
                        if (got && PetService.running) startService(Intent(this@MainActivity, PetService::class.java).setAction(PetService.ACTION_RELOAD))
                        showVersion(if (got) "✅ اتحدث لنسخة جديدة" else "مفيش تحديث جديد")
                    }
                }.start()
            }
        })

        setContentView(ScrollView(this).apply { addView(root); setBackgroundColor(Color.parseColor("#E8F5E9")) })
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 3)
    }

    private var earsSwitch: Switch? = null
    private lateinit var photoInfo: TextView
    private lateinit var versionText: TextView
    private val PICK = 41

    private fun showVersion(extra: String = "") {
        val last = Updater.lastCheck(this)
        val ago = if (last == 0L) "" else " — آخر مرة دوّر: " +
            android.text.format.DateUtils.getRelativeTimeSpanString(last, System.currentTimeMillis(), 60_000L)
        versionText.text = "نسخة مازن رقم ${Updater.currentVersion(this)}$ago" + if (extra.isNotEmpty()) "\n$extra" else ""
    }

    private fun photosChanged() {
        val n = Photos.list(this).size
        photoInfo.text = if (n == 0) "مفيش صور مضافة من الموبايل لسه" else "ضفتي $n صورة من الموبايل، هتظهر مع صور مازن"
        if (PetService.running) startService(Intent(this, PetService::class.java).setAction(PetService.ACTION_PHOTOS))
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK || resultCode != RESULT_OK || data == null) return
        val uris = mutableListOf<Uri>()
        data.clipData?.let { c -> for (i in 0 until c.itemCount) uris += c.getItemAt(i).uri }
        if (uris.isEmpty()) data.data?.let { uris += it }
        if (uris.isEmpty()) return
        photoInfo.text = "بيضيف الصور…"
        Thread {
            var added = 0
            for (u in uris) {
                if (Photos.list(this).size >= Photos.MAX) break
                if (Photos.add(this, u)) added++
            }
            ui.post {
                photosChanged()
                android.widget.Toast.makeText(this, "اتضافت $added صورة 👍", android.widget.Toast.LENGTH_LONG).show()
            }
        }.start()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (requestCode == 5 && grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            earsSwitch?.isChecked = true
        }
    }

    private fun babyAction(id: String) {
        if (!PetService.running) {
            if (!Settings.canDrawOverlays(this)) { onToggle(); return }
            startPet()
            ui.postDelayed({ sendAction(id) }, 1800)
        } else sendAction(id)
    }

    private fun sendAction(id: String) {
        startService(Intent(this, PetService::class.java).setAction(PetService.ACTION_BABY).putExtra("a", id))
        // show him: go to the home screen so the baby is visible
        startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private fun restartIfRunning() {
        if (!PetService.running) return
        stopService(Intent(this, PetService::class.java))
        ui.postDelayed({ startPet() }, 400)
    }

    private val tick = object : Runnable {
        override fun run() {
            ageText.text = ageString()
            ui.postDelayed(this, 30_000)
        }
    }

    private fun plural(n: Long, one: String, two: String, few: String, many: String): String = when {
        n == 1L -> one
        n == 2L -> two
        n in 3..10 -> "$n $few"
        else -> "$n $many"
    }

    private fun ageString(): String {
        val now = ZonedDateTime.now(born.zone)
        if (now.isBefore(born)) return ""
        var months = java.time.temporal.ChronoUnit.MONTHS.between(born, now)
        val from = born.plusMonths(months)
        val rest = Duration.between(from, now)
        val days = rest.toDays()
        val hours = rest.toHours() % 24
        val years = months / 12
        months %= 12
        val parts = mutableListOf<String>()
        if (years > 0) parts += plural(years, "سنة", "سنتين", "سنين", "سنة")
        if (months > 0) parts += plural(months, "شهر", "شهرين", "شهور", "شهر")
        if (days > 0) parts += plural(days, "يوم", "يومين", "أيام", "يوم")
        if (hours > 0) parts += plural(hours, "ساعة", "ساعتين", "ساعات", "ساعة")
        return "🎂 عمر مازن: " + parts.joinToString(" و ")
    }

    override fun onResume() {
        super.onResume()
        if (wantStart && Settings.canDrawOverlays(this)) { wantStart = false; startPet() }
        refresh()
        photosChanged()
        showVersion()
        ui.removeCallbacks(tick)
        tick.run()
    }

    override fun onPause() {
        super.onPause()
        ui.removeCallbacks(tick)
    }

    private fun refresh() {
        val on = PetService.running
        toggle.text = if (on) "إخفاء مازن" else "إظهار مازن على الشاشة"
        (toggle.background as GradientDrawable).setColor(Color.parseColor(if (on) "#E53935" else "#43A047"))
        status.text = when {
            !Settings.canDrawOverlays(this) -> "محتاج إذن «الظهور فوق التطبيقات» — هيتفتح لما تدوسي الزرار"
            on -> "مازن ظاهر على الشاشة دلوقتي"
            else -> "مازن مستخبي"
        }
    }

    private fun onToggle() {
        if (PetService.running) {
            stopService(Intent(this, PetService::class.java))
            toggle.postDelayed({ refresh() }, 300)
            return
        }
        if (!Settings.canDrawOverlays(this)) {
            wantStart = true
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
            return
        }
        startPet()
    }

    private fun startPet() {
        startForegroundService(Intent(this, PetService::class.java))
        toggle.postDelayed({ refresh() }, 400)
    }
}
