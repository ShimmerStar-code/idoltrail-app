// 把本次构建的安装包同步到后台「App 版本与下载」。
//
// ── 这个脚本要解决的三件事 ────────────────────────────────────────────
//
// 1) **幂等**：同一个 tag 重跑（CI 重试、手动重放）不能报「该平台已存在版本」。
//    之前是无脑 POST，后端遇到同平台同版本号直接 40951 ⇒ 流水线在最后一步挂掉，
//    而此时 APK 已经传上 OSS、GitHub Release 也还没建 ⇒ 白跑一轮。
//    现在改成「先查 → 有就改、没有才建」。
//
// 2) **套用升级策略**：应用市场列表 / 最低强制版本 / 安装提醒 / 渠道标签
//    这些字段逐版本手工重填既费事又容易漏（漏了 store_list ⇒ 已上架的应用
//    绕过商店覆盖安装，会被商店判定为非渠道包）。
//    现在从后台取「当前对外版本」的那份策略当模板 ⇒ 发完版不用再回后台补一遍。
//
// 3) **更新说明**：用提交标题当更新说明，总比写死一句
//    「GitHub Actions 发布 v0.1.4」对用户有用。

const required = [
  'APP_VERSION_ACCESS_KEY',
  'APP_API_BASE_URL',
  'RELEASE_VERSION',
  'RELEASE_VERSION_CODE',
  'APK_DOWNLOAD_URL',
  'APK_FILE_SIZE',
]
for (const name of required) {
  if (!process.env[name]) throw new Error(`缺少环境变量 ${name}`)
}

const version = process.env.RELEASE_VERSION
const versionCode = Number(process.env.RELEASE_VERSION_CODE)
const fileSize = Number(process.env.APK_FILE_SIZE)
if (!Number.isSafeInteger(versionCode) || versionCode <= 0) throw new Error('versionCode 无效')
if (!Number.isSafeInteger(fileSize) || fileSize <= 0) throw new Error('APK 文件大小无效')

// 安装包摘要：后台存下来，客户端下载完可校验完整性。
// ⚠️ 之前这个字段一直不传 ⇒ app_versions.sha256 永远是空串
//   ⇒ 后台的「SHA256 校验」开关形同虚设。
// 允许缺省（本地手工跑时没有摘要），但传了就必须是合法摘要。
const sha256 = (process.env.APK_SHA256 || '').trim().toLowerCase()
if (sha256 && !/^[0-9a-f]{64}$/.test(sha256)) {
  throw new Error(`APK_SHA256 格式非法：${process.env.APK_SHA256}`)
}

const baseUrl = process.env.APP_API_BASE_URL.replace(/\/+$/, '')
const accessKey = process.env.APP_VERSION_ACCESS_KEY

/** 调后台接口；失败时抛出带中文原因的 Error。 */
async function api(path, init = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Access-Key': accessKey,
      ...(init.headers || {})
    }
  })
  const body = await res.json().catch(() => null)
  if (!res.ok || body?.code !== 0) {
    throw new Error(
      `后台接口 ${path} 失败：HTTP ${res.status}，${body?.message || '响应格式异常'}`
    )
  }
  return body.data
}

/**
 * 取该平台的升级策略模板（= 当前对外版本的那套策略）。
 *
 * 拿不到不算失败：模板只是省掉手工重填，拿不到就退化成「空策略」，
 * 与改造前的行为一致（那时 CI 也不写这些字段）。
 */
async function fetchPolicyTemplate() {
  try {
    const tpl = await api('/admin/app-versions/template?platform=android')
    return tpl || {}
  } catch (e) {
    console.warn(`[app-version] 读取升级策略模板失败，本次按空策略写入：${e.message}`)
    return {}
  }
}

/** 查同平台是否已经有这个版本号（幂等的关键）。 */
async function findExisting() {
  try {
    const data = await api(
      `/admin/app-versions?platform=android&keyword=${encodeURIComponent(version)}`
    )
    const list = (data && data.list) || []
    return list.find((item) => item && item.version_name === version) || null
  } catch (e) {
    console.warn(`[app-version] 查询已有版本失败，将直接尝试新建：${e.message}`)
    return null
  }
}

const policy = await fetchPolicyTemplate()
const notes =
  (process.env.RELEASE_NOTES || '').trim() ||
  `GitHub Actions 发布 ${process.env.RELEASE_TAG || version}`

const payload = {
  platform: 'android',
  version_name: version,
  version_code: versionCode,
  download_url: process.env.APK_DOWNLOAD_URL,
  file_size: fileSize,
  ...(sha256 ? { sha256 } : {}),
  // 渠道沿用上一版（正式版的渠道标签是空串）。
  // 之前这里写死 'github-actions' —— 那不是后台渠道下拉里的值，
  // 运营在页面上看到的是英文原文，还得手动改回来。
  channel: process.env.RELEASE_CHANNEL || policy.channel || '',
  mandatory: false,
  min_version: policy.min_version || '',
  store_list: policy.store_list || [],
  update_prompt: !!policy.update_prompt,
  update_prompt_content: policy.update_prompt_content || '',
  notes,
  is_current: true
}

const existing = await findExisting()

if (existing) {
  // 已存在（同 tag 重跑，或之前手工建过同版本号）→ 改成更新。
  //
  // ⚠️ PUT 不接受 is_current（它由 set-current 独占），
  //    mandatory 也不动 —— 那两个是运营的决定，重跑不该覆盖。
  await api(`/admin/app-versions/${existing.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      version_code: payload.version_code,
      download_url: payload.download_url,
      file_size: payload.file_size,
      ...(payload.sha256 ? { sha256: payload.sha256 } : {}),
      channel: payload.channel,
      min_version: payload.min_version,
      store_list: payload.store_list,
      update_prompt: payload.update_prompt,
      update_prompt_content: payload.update_prompt_content,
      notes: payload.notes
    })
  })
  await api(`/admin/app-versions/${existing.id}/set-current`, { method: 'POST' })
  console.log(
    `后台已更新 Android ${version}（记录 ID：${existing.id}），并设为当前版本`
  )
} else {
  const created = await api('/admin/app-versions', {
    method: 'POST',
    body: JSON.stringify(payload)
  })
  console.log(
    `后台已发布 Android ${version}，记录 ID：${(created && created.id) || '未知'}`
  )
}
