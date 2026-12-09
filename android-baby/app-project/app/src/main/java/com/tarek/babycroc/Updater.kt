package com.tarek.babycroc

import android.content.Context
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Content updates (the whole pet: code, art, photos, voices) come from a Google Drive folder shared
 * by link (its id is written into assets/folder.txt by build.sh from the private pack, not kept in git). The folder's public listing names files mazen-android-<N>.js;
 * the highest N newer than what we have is downloaded, checked and kept in the app's private files.
 * A file that fails to start the pet is marked bad and the built-in copy is used again.
 */
object Updater {
    private const val PREFIX = "mazen-android-"
    private const val K_VER = "contentVersion"
    private const val K_BAD = "badVersion"
    private const val K_CHECKED = "lastCheck"

    fun builtinVersion(ctx: Context): Int = try {
        ctx.assets.open("version.txt").bufferedReader().readText().trim().toInt()
    } catch (_: Exception) { 0 }

    private fun file(ctx: Context) = File(ctx.filesDir, "update/current.js")

    /** The downloaded pet script to run, or null for the built-in one. */
    fun activeFile(ctx: Context): File? {
        val p = ctx.getSharedPreferences(PetService.PREFS, Context.MODE_PRIVATE)
        val f = file(ctx)
        val v = p.getInt(K_VER, 0)
        return if (f.exists() && v > builtinVersion(ctx) && v != p.getInt(K_BAD, -1)) f else null
    }

    fun currentVersion(ctx: Context): Int = if (activeFile(ctx) != null)
        ctx.getSharedPreferences(PetService.PREFS, Context.MODE_PRIVATE).getInt(K_VER, 0) else builtinVersion(ctx)

    fun lastCheck(ctx: Context): Long = ctx.getSharedPreferences(PetService.PREFS, Context.MODE_PRIVATE).getLong(K_CHECKED, 0)

    fun markBad(ctx: Context) {
        val p = ctx.getSharedPreferences(PetService.PREFS, Context.MODE_PRIVATE)
        p.edit().putInt(K_BAD, p.getInt(K_VER, 0)).apply()
        file(ctx).delete()
    }

    private fun get(url: String, limit: Int): ByteArray? {
        var u = URL(url)
        repeat(6) {
            val c = u.openConnection() as HttpURLConnection
            c.connectTimeout = 15000; c.readTimeout = 60000
            c.instanceFollowRedirects = false
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) MazenCroc")
            val code = c.responseCode
            if (code in 300..399) {
                val loc = c.getHeaderField("Location") ?: return null
                u = URL(u, loc); c.disconnect(); return@repeat
            }
            if (code != 200) { c.disconnect(); return null }
            c.inputStream.use { ins ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = ins.read(buf); if (n < 0) break
                    out.write(buf, 0, n)
                    if (out.size() > limit) return null
                }
                return out.toByteArray()
            }
        }
        return null
    }

    /** Runs on a background thread. Returns true when a new version was installed. */
    fun check(ctx: Context): Boolean {
        val p = ctx.getSharedPreferences(PetService.PREFS, Context.MODE_PRIVATE)
        try {
            val folder = try { ctx.assets.open("folder.txt").bufferedReader().readText().trim() } catch (_: Exception) { "" }
            if (!folder.matches(Regex("[A-Za-z0-9_-]{10,}"))) return false
            val html = get("https://drive.google.com/embeddedfolderview?id=$folder", 2_000_000)?.toString(Charsets.UTF_8) ?: return false
            p.edit().putLong(K_CHECKED, System.currentTimeMillis()).apply()
            val rx = Regex("""id="entry-([A-Za-z0-9_-]+)"(?:(?!id="entry-).)*?flip-entry-title">\s*${Regex.escape(PREFIX)}(\d+)\.js\s*<""", RegexOption.DOT_MATCHES_ALL)
            var best: Pair<String, Int>? = null
            for (m in rx.findAll(html)) {
                val n = m.groupValues[2].toIntOrNull() ?: continue
                if (best == null || n > best.second) best = m.groupValues[1] to n
            }
            val (id, n) = best ?: return false
            if (n <= currentVersion(ctx) || n == p.getInt(K_BAD, -1)) return false
            val data = get("https://drive.usercontent.google.com/download?id=$id&export=download&confirm=t", 60_000_000) ?: return false
            val text = data.toString(Charsets.UTF_8)
            if (!text.startsWith("/*mazen-update:$n*/") || !text.trimEnd().endsWith("/*mazen-end*/")) return false
            val f = file(ctx)
            f.parentFile?.mkdirs()
            val tmp = File(f.parentFile, "download.tmp")
            tmp.writeBytes(data)
            if (!tmp.renameTo(f)) { f.delete(); if (!tmp.renameTo(f)) return false }
            p.edit().putInt(K_VER, n).apply()
            return true
        } catch (_: Exception) {
            return false
        }
    }
}
