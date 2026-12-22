package com.remotecompanion.app

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity

class UninstallGuardActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                goHomeAndFinish()
            }
        })

        val density = resources.displayMetrics.density
        val pad = (24 * density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B1020"))
            setPadding(pad, pad, pad, pad)
        }

        val cardBg = GradientDrawable().apply {
            setColor(Color.parseColor("#131A2E"))
            setStroke((1 * density).toInt().coerceAtLeast(1), Color.parseColor("#2A3656"))
            cornerRadius = 16 * density
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg
            setPadding(pad, pad, pad, pad)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val title = TextView(this).apply {
            text = "Security Verification"
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
        }

        val subtitle = TextView(this).apply {
            text = "Enter PIN to continue"
            textSize = 14f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, (6 * density).toInt(), 0, (18 * density).toInt())
        }

        val pinInput = EditText(this).apply {
            hint = "Enter PIN"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setPadding((14 * density).toInt(), (12 * density).toInt(), (14 * density).toInt(), (12 * density).toInt())
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#0B1020"))
                setStroke((1 * density).toInt().coerceAtLeast(1), Color.parseColor("#334155"))
                cornerRadius = 10 * density
            }
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            val lp = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            lp.topMargin = (18 * density).toInt()
            layoutParams = lp
        }

        val cancelBtn = Button(this).apply {
            text = "Cancel"
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = (8 * density).toInt()
            }
            setOnClickListener { goHomeAndFinish() }
        }

        val verifyBtn = Button(this).apply {
            text = "Verify"
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                val entered = pinInput.text.toString().trim()
                if (entered == APP_PIN) {
                    markUnlocked(this@UninstallGuardActivity)
                    ActivityMonitor.log("security", "Uninstall/Settings guard unlocked with PIN")
                    finish()
                } else {
                    pinInput.setText("")
                    Toast.makeText(this@UninstallGuardActivity, "Incorrect PIN", Toast.LENGTH_SHORT).show()
                    ActivityMonitor.log("security", "Wrong PIN entered on Uninstall Guard")
                    RemoteCompanionService.triggerIntruderPhoto(this@UninstallGuardActivity)
                }
            }
        }

        btnRow.addView(cancelBtn)
        btnRow.addView(verifyBtn)

        card.addView(title)
        card.addView(subtitle)
        card.addView(pinInput)
        card.addView(btnRow)
        root.addView(card)
        setContentView(root)
    }

    private fun goHomeAndFinish() {
        try {
            val home = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            startActivity(home)
        } catch (_: Exception) {
        }
        finish()
    }

    companion object {
        private const val APP_PIN = "24273114"
        private const val KEY_ALLOW_UNTIL = "allow_uninstall_until_ms"

        fun markUnlocked(context: Context) {
            val prefs = context.getSharedPreferences(RemoteCompanionService.PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().putLong(KEY_ALLOW_UNTIL, System.currentTimeMillis() + 120_000L).apply()
        }

        fun isUnlockedWindowActive(context: Context): Boolean {
            val prefs = context.getSharedPreferences(RemoteCompanionService.PREFS_NAME, Context.MODE_PRIVATE)
            return System.currentTimeMillis() < prefs.getLong(KEY_ALLOW_UNTIL, 0L)
        }
    }
}
