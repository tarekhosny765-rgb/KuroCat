package com.tarek.babycroc

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import java.io.File

/** Photos added from the phone's gallery: square 300-px JPEGs in the app's private files. */
object Photos {
    const val MAX = 80
    private const val SIDE = 300

    private fun dir(ctx: Context) = File(ctx.filesDir, "photos").apply { mkdirs() }

    fun list(ctx: Context): List<File> =
        dir(ctx).listFiles { f -> f.name.endsWith(".jpg") }?.sortedBy { it.name } ?: emptyList()

    fun clear(ctx: Context) {
        dir(ctx).listFiles()?.forEach { it.delete() }
    }

    /** Returns true if the picture was added. Runs on a background thread. */
    fun add(ctx: Context, uri: Uri): Boolean = try {
        val cr = ctx.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        cr.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) false else {
            var sample = 1
            while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SIDE) sample *= 2
            val bmp = cr.openInputStream(uri)?.use {
                BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
            }
            if (bmp == null) false else {
                val rot = try {
                    cr.openInputStream(uri)?.use {
                        when (ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
                            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                            else -> 0f
                        }
                    } ?: 0f
                } catch (_: Exception) { 0f }
                // centre square crop, scaled to SIDE, turned upright
                val s = minOf(bmp.width, bmp.height)
                val m = Matrix().apply {
                    postScale(SIDE.toFloat() / s, SIDE.toFloat() / s)
                    postRotate(rot)
                }
                val sq = Bitmap.createBitmap(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, m, true)
                val f = File(dir(ctx), "p_${System.currentTimeMillis()}_${(Math.random() * 1000).toInt()}.jpg")
                f.outputStream().use { sq.compress(Bitmap.CompressFormat.JPEG, 86, it) }
                if (sq !== bmp) sq.recycle()
                bmp.recycle()
                true
            }
        }
    } catch (_: Exception) { false }

    /** JS array literal of file:// URLs for the pet page. */
    fun jsList(ctx: Context): String =
        list(ctx).joinToString(",", "[", "]") { "'" + Uri.fromFile(it).toString().replace("'", "") + "'" }
}
