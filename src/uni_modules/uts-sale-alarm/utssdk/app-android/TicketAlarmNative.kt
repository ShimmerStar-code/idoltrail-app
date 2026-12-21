package uts.sdk.modules.utsSaleAlarm

import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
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
    private const val TAG = "TicketSaleAlarm"
    private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    private const val LOOKUP_FLAGS = PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
    private var reconciled = false

    private fun store(ctx: Context) = ctx.getSharedPreferences(CHANNEL, Context.MODE_PRIVATE)

    // 用 URI 区分轮次，避免截断 64 位 ID 或 hash 冲突。退订时只取消自己的 PendingIntent。
    private fun pending(ctx: Context, key: String, lookupOnly: Boolean = false): PendingIntent? {
        val intent = Intent(ctx, TicketAlarmReceiver::class.java).setAction(FIRE)
            .setData(Uri.parse("idoltrail-alarm://sale/$key"))
        return PendingIntent.getBroadcast(ctx, 0, intent, if (lookupOnly) LOOKUP_FLAGS else FLAGS)
    }

    // 没有预约时禁用接收器，避免开机、更新或权限变化无谓地拉起进程。
    // 有预约时保持启用，以便系统在退出应用后按时投递及在重启后恢复。
    private fun enableReceiver(ctx: Context, enabled: Boolean) {
        val pm = ctx.packageManager
        val component = ComponentName(ctx, TicketAlarmReceiver::class.java)
        val current = pm.getComponentEnabledSetting(component)
        val currentlyEnabled = current != PackageManager.COMPONENT_ENABLED_STATE_DISABLED &&
            current != PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER &&
            current != PackageManager.COMPONENT_ENABLED_STATE_DISABLED_UNTIL_USED
        if (currentlyEnabled == enabled) return
        pm.setComponentEnabledSetting(component,
            if (enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP)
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
        // 进程重新创建后系统可能已清除预约，先完整恢复一次。
        return runCatching { schedule(ctx, JSONArray(json), restore = !reconciled) }
            .onSuccess { reconciled = true }.getOrDefault("error")
    }

    private fun schedule(ctx: Context, list: JSONArray, restore: Boolean = false): String {
        val manager = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val exact = Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms()
        val wanted = linkedMapOf<String, JSONObject>()
        for (i in 0 until list.length()) {
            val row = list.getJSONObject(i)
            if (row.getLong("at") > System.currentTimeMillis()) wanted[row.getString("key")] = row
            if (wanted.size == LIMIT) break
        }
        val prefs = store(ctx)
        if (wanted.isNotEmpty()) enableReceiver(ctx, true)
        val editor = prefs.edit()
        for (key in prefs.all.keys - wanted.keys) {
            pending(ctx, key, lookupOnly = true)?.let {
                manager.cancel(it)
                it.cancel()
            }
            editor.remove(key)
        }
        val needsSchedule = mutableListOf<Pair<String, JSONObject>>()
        for ((key, row) in wanted) {
            val previous = prefs.getString(key, null)?.let { runCatching { JSONObject(it) }.getOrNull() }
            // 系统预约的身份由 key 决定。仅内容变化时更新本地通知内容即可。
            val unchanged = !restore && previous != null &&
                previous.optLong("at") == row.optLong("at") &&
                previous.has("_exact") && previous.optBoolean("_exact") == exact &&
                pending(ctx, key, lookupOnly = true) != null
            if (unchanged) {
                row.put("_exact", exact)
            } else {
                row.remove("_exact")
                needsSchedule.add(key to row)
            }
            editor.putString(key, row.toString())
        }
        // 先保存预约。若系统拒绝调度，未标记的预约可在下次同步或恢复时重试。
        editor.apply()
        if (wanted.isEmpty()) enableReceiver(ctx, false)
        for ((key, row) in needsSchedule) {
            val token = pending(ctx, key) ?: return "error"
            val at = row.getLong("at")
            if (exact) {
                manager.setAlarmClock(AlarmManager.AlarmClockInfo(at, launch(ctx)), token)
            } else if (Build.VERSION.SDK_INT >= 23) {
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, token)
            }
            row.put("_exact", exact)
            prefs.edit().putString(key, row.toString()).apply()
        }
        return when {
            !exact -> "permission"
            list.length() > LIMIT -> "partial"
            else -> "ok"
        }
    }

    @Synchronized fun receive(ctx: Context, intent: Intent) {
        val prefs = store(ctx)
        val action = intent.action ?: return
        if (action != FIRE && action != Intent.ACTION_BOOT_COMPLETED &&
            action != Intent.ACTION_MY_PACKAGE_REPLACED &&
            action != "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED") return
        // 仅记录触发类型，便于真机区分系统恢复与实际开票提醒。
        Log.i(TAG, "received $action")
        runCatching {
            if (action != FIRE) {
                val list = JSONArray()
                prefs.all.values.forEach { list.put(JSONObject(it as String)) }
                schedule(ctx, list, restore = true)
                reconciled = true
                return
            }
            val key = intent.data?.lastPathSegment ?: return
            val row = JSONObject(prefs.getString(key, null) ?: return)
            val late = System.currentTimeMillis() - row.getLong("at")
            if (late < 0L) return
            prefs.edit().remove(key).apply()
            if (prefs.all.isEmpty()) enableReceiver(ctx, false)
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
