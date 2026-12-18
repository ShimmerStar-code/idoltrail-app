package uts.sdk.modules.utsSaleAlarm

import android.app.*
import android.content.*
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import io.dcloud.uts.UTSAndroid
import org.json.JSONArray
import org.json.JSONObject

class TicketAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        TicketAlarmNative.receive(context, intent)
    }
}

object TicketAlarmNative {
    private const val CHANNEL = "ticket-sale-alarm"
    private const val FIRE = "idoltrail.ticket.SALE_ALARM"
    private const val LIMIT = 100
    private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    private fun store(ctx: Context) = ctx.getSharedPreferences(CHANNEL, Context.MODE_PRIVATE)

    // 用 URI 区分轮次，避免截断 64 位 ID 或 hash 冲突。退订时只取消自己的 PendingIntent。
    private fun pending(ctx: Context, key: String): PendingIntent {
        val intent = Intent(ctx, TicketAlarmReceiver::class.java).setAction(FIRE)
            .setData(Uri.parse("idoltrail-alarm://sale/$key"))
        return PendingIntent.getBroadcast(ctx, 0, intent, FLAGS)
    }

    private fun launch(ctx: Context): PendingIntent? {
        val intent = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
        return PendingIntent.getActivity(ctx, 0, intent, FLAGS)
    }

    @JvmStatic fun openSettings() {
        val ctx = UTSAndroid.getUniActivity() ?: return
        if (Build.VERSION.SDK_INT >= 31) {
            val uri = Uri.parse("package:" + ctx.packageName)
            runCatching { ctx.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, uri)) }
                .onFailure { ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri)) }
        }
    }

    @JvmStatic @Synchronized fun replace(json: String): String {
        val ctx = UTSAndroid.getAppContext() ?: return "error"
        return runCatching { schedule(ctx, JSONArray(json)) }.getOrDefault("error")
    }

    private fun schedule(ctx: Context, list: JSONArray): String {
        val manager = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val exact = Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms()
        val wanted = linkedMapOf<String, JSONObject>()
        for (i in 0 until list.length()) {
            val row = list.getJSONObject(i)
            if (row.getLong("at") > System.currentTimeMillis()) wanted[row.getString("key")] = row
            if (wanted.size == LIMIT) break
        }
        val prefs = store(ctx)
        val editor = prefs.edit()
        for (key in prefs.all.keys - wanted.keys) {
            manager.cancel(pending(ctx, key))
            editor.remove(key)
        }
        // 先记录期望状态。即使系统拒绝调度，重启或授予权限后也能重新安排。
        wanted.forEach { (key, row) -> editor.putString(key, row.toString()) }
        editor.apply()
        for ((key, row) in wanted) {
            val token = pending(ctx, key)
            val at = row.getLong("at")
            if (exact) {
                manager.setAlarmClock(AlarmManager.AlarmClockInfo(at, launch(ctx)), token)
            } else if (Build.VERSION.SDK_INT >= 23) {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, token)
            }
        }
        return when {
            !exact -> "permission"
            list.length() > LIMIT -> "partial"
            else -> "ok"
        }
    }

    @Synchronized fun receive(ctx: Context, intent: Intent) {
        val prefs = store(ctx)
        runCatching {
            if (intent.action != FIRE) {
                val list = JSONArray()
                prefs.all.values.forEach { list.put(JSONObject(it as String)) }
                schedule(ctx, list)
                return
            }
            val key = intent.data?.lastPathSegment ?: return
            val row = JSONObject(prefs.getString(key, null) ?: return)
            val late = System.currentTimeMillis() - row.getLong("at")
            if (late < 0L) return
            prefs.edit().remove(key).apply()
            if (late >= 300000L) return
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            val builder = if (Build.VERSION.SDK_INT >= 26) {
                val channel = NotificationChannel(CHANNEL, "开票闹钟", NotificationManager.IMPORTANCE_HIGH)
                channel.setSound(sound, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
                channel.enableVibration(true)
                nm.createNotificationChannel(channel)
                Notification.Builder(ctx, CHANNEL).setTimeoutAfter(300000L - late)
            } else {
                Notification.Builder(ctx).setSound(sound).setPriority(Notification.PRIORITY_HIGH)
            }
            val notification = builder.setCategory(Notification.CATEGORY_ALARM)
                .setSmallIcon(ctx.applicationInfo.icon).setContentIntent(launch(ctx))
                .setContentTitle(row.getString("title")).setContentText(row.getString("body"))
                .setAutoCancel(true).build()
            nm.notify(key, 0, notification)
        }
    }
}
