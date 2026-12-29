package com.miradge.agent

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.SweepGradient
import android.view.View
import android.view.WindowManager
import android.view.animation.LinearInterpolator

/**
 * A thin colour that slowly travels around the screen edge while the agent is working. It never takes touches,
 * so the phone stays fully usable underneath. Quiet on purpose: 3 dp, slow, and gone the moment the task ends.
 */
class EdgeGlow(private val ctx: Context) {
    private var view: GlowView? = null
    private var spin: ValueAnimator? = null

    private class GlowView(c: Context) : View(c) {
        var angle = 0f
        private val density = c.resources.displayMetrics.density
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 3f * density }
        private val matrix = Matrix()
        private var shader: SweepGradient? = null
        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
            shader = SweepGradient(w / 2f, h / 2f,
                intArrayOf(Color.parseColor("#2DD4BF"), Color.parseColor("#C5A85A"), Color.parseColor("#8B7CF6"), Color.parseColor("#2DD4BF")),
                floatArrayOf(0f, 0.38f, 0.72f, 1f))
            paint.shader = shader
        }
        override fun onDraw(canvas: Canvas) {
            val s = shader ?: return
            matrix.setRotate(angle, width / 2f, height / 2f)
            s.setLocalMatrix(matrix)
            val inset = paint.strokeWidth / 2f
            canvas.drawRoundRect(RectF(inset, inset, width - inset, height - inset), 28f * density, 28f * density, paint)
        }
    }

    fun show() {
        if (view != null) return
        val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val v = GlowView(ctx).apply { alpha = 0f }
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT)
        try { wm.addView(v, params) } catch (_: Exception) { return }
        view = v
        v.animate().alpha(0.85f).setDuration(350).start()
        spin = ValueAnimator.ofFloat(0f, 360f).apply {
            duration = 5000; repeatCount = ValueAnimator.INFINITE; interpolator = LinearInterpolator()
            addUpdateListener { v.angle = it.animatedValue as Float; v.invalidate() }
            start()
        }
    }

    fun hide() {
        val v = view ?: return
        view = null
        spin?.cancel(); spin = null
        val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        v.animate().alpha(0f).setDuration(250).withEndAction { try { wm.removeView(v) } catch (_: Exception) {} }.start()
    }
}
