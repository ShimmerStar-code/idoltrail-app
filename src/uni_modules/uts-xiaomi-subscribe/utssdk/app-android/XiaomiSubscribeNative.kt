package uts.sdk.modules.utsXiaomiSubscribe

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import io.dcloud.uts.UTSAndroid
import java.lang.reflect.Proxy
import java.util.ArrayList

/**
 * 小米订阅授权（requestSubscribeChannel）的**反射封装**。
 *
 * 为什么用反射而不是直接 import 小米类：
 *   requestSubscribeChannel 只存在于 com.getui.opt:xmp >= 3.3.7。
 *   DCloud 云打包内置的是 xmp 3.3.3，本插件在 config.json 里声明 xmp:3.3.7 顶版，
 *   但**顶版只在云打包生效**；本地标准基座编译期若静态引用该方法会直接
 *   unresolved reference，导致整个 App 编译失败。
 *   反射让编译期零三方依赖，运行时按能力探测优雅降级。
 *
 * 反射目标：
 *   com.xiaomi.mipush.sdk.MiPushClient#requestSubscribeChannel(Context, ArrayList, Callback)  [static]
 *   com.xiaomi.mipush.sdk.MiPushClient#checkSubscribeChannelSupport(Context) [static]
 *   com.xiaomi.mipush.sdk.SubscribeRemindManager$Callback#onResult(int, Bundle)
 */
object XiaomiSubscribeNative {
    private const val MI_PUSH_CLIENT = "com.xiaomi.mipush.sdk.MiPushClient"

    /**
     * 小米回调接口的**二进制名**（内部类用 `$` 分隔，不是 `.`）。
     *
     * ⚠️ Kotlin 普通字符串里 `\$` 是转义，运行时得到的是 `$` —— 正好是 Java 内部类名。
     */
    private const val CALLBACK_CLASS = "com.xiaomi.mipush.sdk.SubscribeRemindManager\$Callback"

    /** 小米回调里逐 channel 结果的 key（值为 JSON 字符串） */
    private const val KEY_OPEN_CHANNEL_RESULT = "open_channel_result"

    /** 插件自定义错误码（非小米定义），与 interface.uts 保持一致 */
    const val ERR_NOT_ANDROID = -20001
    const val ERR_NO_SDK = -20002
    const val ERR_SDK_TOO_OLD = -20003
    const val ERR_INTERNAL = -20004

    /**
     * 当前包是否具备调用小米订阅 API 的能力。
     *
     * 两步：先确认类在不在（包内有没有小米 SDK），再确认方法在不在（SDK 版本够不够）。
     */
    fun hasSupport(): Boolean =
        try {
            val clazz = Class.forName(MI_PUSH_CLIENT)
            findRequestMethod(clazz) != null
        } catch (e: Throwable) {
            false
        }

    /** 返回 enabled/disabled/unsupported/unknown，失败不会被误判为关闭。 */
    fun getSubscribeChannelState(channelId: String): String {
        val context: Context = UTSAndroid.getAppContext() ?: return "unknown"
        if (channelId.isEmpty()) {
            return "unknown"
        }
        if (Build.VERSION.SDK_INT < 26) {
            return "unsupported"
        }
        return try {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (!manager.areNotificationsEnabled()) {
                return "disabled"
            }
            val id = "mipush|${context.packageName}|$channelId"
            val channel = manager.getNotificationChannel(id) ?: return "disabled"
            if (channel.importance == NotificationManager.IMPORTANCE_NONE) "disabled" else "enabled"
        } catch (e: Throwable) {
            "unknown"
        }
    }

    /** 打开系统 channel 设置，由用户操作后再按真实状态同步。 */
    fun openSubscribeChannelSettings(channelId: String): Boolean {
        val context: Context = UTSAndroid.getAppContext() ?: return false
        if (channelId.isEmpty()) {
            return false
        }
        return try {
            val intent = if (Build.VERSION.SDK_INT >= 26) {
                Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                    putExtra(Settings.EXTRA_CHANNEL_ID, "mipush|${context.packageName}|$channelId")
                }
            } else {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                }
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            true
        } catch (e: Throwable) {
            false
        }
    }

    /**
     * 发起小米订阅请求。
     *
     * @param channelIds 待订阅的 channel id 列表（最多 3 个，超出部分小米会丢弃）。
     *                   类型用 MutableList 而不是 Array：UTS 传入的是
     *                   `io.dcloud.uts.UTSArray`，它继承 `java.util.ArrayList`，
     *                   对应 Kotlin 的 MutableList；写成 Array 会编译不过
     *                   （argument type mismatch: UTSArray<String> vs Array<String>）。
     * @param callback   (code, openChannelResultJson) -> Unit
     *                   code 为小米弹窗结果码；openChannelResultJson 为逐 channel 结果的
     *                   JSON 字符串（形如 [{"channelId":"x","code":100}]），无结果时为空串
     */
    fun requestSubscribeChannel(
        channelIds: MutableList<String>,
        callback: (Int, String) -> Unit,
    ) {
        val context: Context? = UTSAndroid.getAppContext()
        if (context == null) {
            callback(ERR_INTERNAL, "")
            return
        }
        if (channelIds.isEmpty()) {
            // 参数异常，与小米 -600 语义一致
            callback(-600, "")
            return
        }
        try {
            val clazz = Class.forName(MI_PUSH_CLIENT)
            val method = findRequestMethod(clazz)
            if (method == null) {
                // 类在但方法不在 → SDK 版本过低
                callback(ERR_SDK_TOO_OLD, "")
                return
            }
            val callbackClass = Class.forName(CALLBACK_CLASS)
            // 小米的回调是接口，用动态代理实现，无需编译期依赖小米类
            val proxy =
                Proxy.newProxyInstance(
                    callbackClass.classLoader,
                    arrayOf(callbackClass),
                ) { _, m, args ->
                    if (m.name == "onResult" && args != null && args.size >= 2) {
                        val code = (args[0] as Int)
                        val bundle = args[1] as Bundle?
                        val json = bundle?.getString(KEY_OPEN_CHANNEL_RESULT) ?: ""
                        callback(code, json)
                    }
                    null
                }
            val list = ArrayList<String>()
            for (id in channelIds) {
                list.add(id)
            }
            method.invoke(null, context, list, proxy)
        } catch (e: ClassNotFoundException) {
            callback(ERR_NO_SDK, "")
        } catch (e: NoSuchMethodException) {
            callback(ERR_SDK_TOO_OLD, "")
        } catch (e: Throwable) {
            callback(ERR_INTERNAL, e.toString())
        }
    }

    /**
     * 小米侧能力探测：checkSubscribeChannelSupport(Context) -> boolean。
     *
     * 返回 false 表示设备/系统侧不支持（xmsf 版本过低等），此时弹窗必然失败。
     * 反射拿不到该方法（SDK 过旧）时返回 true，让后续调用去报更准确的错误码。
     */
    fun checkDeviceSupport(): Boolean {
        val context: Context? = UTSAndroid.getAppContext()
        if (context == null) {
            return false
        }
        return try {
            val clazz = Class.forName(MI_PUSH_CLIENT)
            val m = clazz.getMethod("checkSubscribeChannelSupport", Context::class.java)
            (m.invoke(null, context) as? Boolean) ?: true
        } catch (e: Throwable) {
            true
        }
    }

    /**
     * 找出 requestSubscribeChannel 方法。
     *
     * 小米有多个重载：
     *   (Context, ArrayList, Callback)      ← 本插件要的
     *   (Context, Bundle, Callback)
     * 必须按参数类型精确匹配，否则会调到 Bundle 那个重载上。
     */
    private fun findRequestMethod(clazz: Class<*>): java.lang.reflect.Method? =
        try {
            val callbackClass = Class.forName(CALLBACK_CLASS)
            clazz.getMethod(
                "requestSubscribeChannel",
                Context::class.java,
                ArrayList::class.java,
                callbackClass,
            )
        } catch (e: Throwable) {
            null
        }
}
