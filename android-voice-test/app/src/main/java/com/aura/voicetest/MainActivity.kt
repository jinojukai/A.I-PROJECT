package com.aura.voicetest

import android.app.Activity
import android.content.Intent
import android.media.MediaPlayer
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

class MainActivity : Activity() {
    private var player: MediaPlayer? = null
    private lateinit var status: TextView
    private lateinit var playButton: Button
    private var selectedUri: Uri? = null

    private val pickAudio = registerForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            selectedUri = uri
            contentResolver.takePersistableUriPermission(
                uri, Intent.FLAG_GRANT_READ_URI_PERMISSION
            )
            releasePlayer()
            status.text = "Đã chọn file WAV. Nhấn Phát để nghe."
            playButton.isEnabled = true
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(28, 36, 28, 36)
            setBackgroundColor(0xFF101522.toInt())
        }

        val title = TextView(this).apply {
            text = "AURA VOICE TEST"
            textSize = 25f
            setTextColor(0xFFF2F5FF.toInt())
            gravity = Gravity.CENTER
        }
        val subtitle = TextView(this).apply {
            text = "Trình nghe thử giọng anime Việt / Anh"
            textSize = 15f
            setTextColor(0xFFB8C3D9.toInt())
            gravity = Gravity.CENTER
            setPadding(0, 12, 0, 28)
        }
        status = TextView(this).apply {
            text = "Chưa có file âm thanh. Hãy tải WAV từ workflow AURA Voice Test trên GitHub."
            textSize = 14f
            setTextColor(0xFFE0E7F5.toInt())
            gravity = Gravity.CENTER
            setPadding(0, 12, 0, 24)
        }
        val chooseButton = Button(this).apply {
            text = "Chọn file WAV"
            setOnClickListener { pickAudio.launch(arrayOf("audio/wav", "audio/x-wav", "audio/*")) }
        }
        playButton = Button(this).apply {
            text = "Phát"
            isEnabled = false
            setOnClickListener { playSelected() }
        }
        val stopButton = Button(this).apply {
            text = "Dừng"
            setOnClickListener {
                player?.pause()
                player?.seekTo(0)
                playButton.text = "Phát"
                status.text = "Đã dừng."
            }
        }
        val note = TextView(this).apply {
            text = "APK này phát file WAV do VoxCPM2 tạo ra; không chạy mô hình AI bên trong điện thoại."
            textSize = 12f
            setTextColor(0xFF93A1BA.toInt())
            gravity = Gravity.CENTER
            setPadding(0, 28, 0, 0)
        }

        listOf(title, subtitle, status, chooseButton, playButton, stopButton, note).forEach {
            root.addView(it, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = 10 })
        }
        setContentView(root)
    }

    private fun playSelected() {
        val uri = selectedUri ?: return
        try {
            releasePlayer()
            player = MediaPlayer().apply {
                setDataSource(this@MainActivity, uri)
                setOnPreparedListener {
                    it.start()
                    playButton.text = "Đang phát…"
                    status.text = "Đang phát giọng AURA."
                }
                setOnCompletionListener {
                    playButton.text = "Phát lại"
                    status.text = "Phát xong."
                }
                setOnErrorListener { _, _, _ ->
                    status.text = "Không phát được file này. Hãy chọn file WAV hợp lệ."
                    playButton.text = "Phát"
                    true
                }
                prepareAsync()
            }
        } catch (error: Exception) {
            status.text = "Lỗi mở âm thanh: ${error.localizedMessage ?: "không xác định"}"
        }
    }

    private fun releasePlayer() {
        player?.release()
        player = null
        playButton.text = "Phát"
    }

    override fun onDestroy() {
        releasePlayer()
        super.onDestroy()
    }
}
