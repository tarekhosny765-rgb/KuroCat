package com.tarek.babycroc

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView

class MainActivity : Activity() {

    private lateinit var toggle: Button
    private lateinit var status: TextView
    private var wantStart = false

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#E8F5E9")
        val prefs = getSharedPreferences(PetService.PREFS, MODE_PRIVATE)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(24), dp(28), dp(24), dp(24))
            setBackgroundColor(Color.parseColor("#E8F5E9"))
            gravity = Gravity.CENTER_HORIZONTAL
        }
        root.addView(ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            layoutParams = LinearLayout.LayoutParams(dp(120), dp(120))
        })
        root.addView(TextView(this).apply {
            text = "البيبي والتمساح"
            textSize = 26f; setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#2E7D32")); gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, dp(4))
        })
        status = TextView(this).apply {
            textSize = 15f; gravity = Gravity.CENTER; setTextColor(Color.DKGRAY)
            setPadding(0, 0, 0, dp(18))
        }
        root.addView(status)

        toggle = Button(this).apply {
            textSize = 20f; setTextColor(Color.WHITE); isAllCaps = false
            background = GradientDrawable().apply { cornerRadius = dp(28).toFloat(); setColor(Color.parseColor("#43A047")) }
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(60))
            setOnClickListener { onToggle() }
        }
        root.addView(toggle)

        fun slider(title: String, key: String, def: Int, min: Int, max: Int) {
            val label = TextView(this).apply { textSize = 16f; setTextColor(Color.BLACK); setPadding(0, dp(22), 0, dp(4)) }
            fun upd(v: Int) { label.text = "$title: $v" }
            upd(prefs.getInt(key, def))
            root.addView(label)
            root.addView(SeekBar(this).apply {
                this.max = max - min
                progress = prefs.getInt(key, def) - min
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(40))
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
            textSize = 15f; setTextColor(Color.parseColor("#33691E")); setPadding(0, dp(22), 0, 0)
            text = "• دوس على وشه: يعمل صوته ويضم شفايفه\n" +
                "• امسح على راسه بصباعك: يضحك\n" +
                "• امسكه من جسمه أو الكيبورد وحركه: يتنقل في الشاشة\n" +
                "• هزه يمين وشمال بسرعة: يعيط\n" +
                "• دوس على الكيبورد: يدوس الزرار\n" +
                "• سيبه شوية: ياخد السكاتة وبعدين ينام\n" +
                "• التمساح بيبص على صباعك ويزعل لو قربت من البيبي"
        })

        setContentView(ScrollView(this).apply { addView(root); setBackgroundColor(Color.parseColor("#E8F5E9")) })

        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 3)
    }

    override fun onResume() {
        super.onResume()
        if (wantStart && Settings.canDrawOverlays(this)) { wantStart = false; startPet() }
        refresh()
    }

    private fun refresh() {
        val on = PetService.running
        toggle.text = if (on) "إخفاء البيبي" else "إظهار البيبي على الشاشة"
        (toggle.background as GradientDrawable).setColor(Color.parseColor(if (on) "#E53935" else "#43A047"))
        status.text = when {
            !Settings.canDrawOverlays(this) -> "محتاج إذن «الظهور فوق التطبيقات» — هيتفتح لما تدوس الزرار"
            on -> "البيبي ظاهر على الشاشة دلوقتي"
            else -> "البيبي مستخبي"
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
