#!/usr/bin/env node
/**
 * 向**单个 cid** 发一条测试推送（走生产下发链路 unipush-send）。
 *
 * 为什么要有这个脚本：
 *   服务端正常下发是「按用户群发」——一次会带上该用户所有历史 cid
 *   （鸿蒙上 device_id/cid 每次冷启动都变 ⇒ 库里同一台机器有 N 条记录），
 *   结果是**分不清到底是哪一台设备收到的**。
 *   本脚本只发一个 cid ⇒ 设备端「有没有收到」与「回执状态」一一对应。
 *
 * 用法：
 *   npm run push:probe -- <cid> ["标题"] ["正文"]
 *   例：npm run push:probe -- <cid>
 *
 * 密钥来源（都不入库）：
 *   1) 环境变量 UNIPUSH_SECRET
 *   2) 仓库根目录 .env（本地开发用的那份，与云函数环境变量一致）
 *
 * ⚠️ 副作用：这是一条**真实**推送，会真的出现在用户设备上。
 * ⚠️ 回执语义：`successed_offline` 只代表个推受理了离线任务，
 *    **不代表设备已收到**（厂商通道失败不会回传给个推 REST API）。
 *    判定「设备收到」只能看设备通知栏 / 华为侧日志。
 */

import { createHmac } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '..')

const APPID = process.env.UNIPUSH_APPID || '__UNI__F1F9279'
const CLOUD_URL =
  process.env.UNIPUSH_CLOUD_URL || 'https://dcloud.idoltrail.com/unipush-send'

/** 读密钥：环境变量优先，其次仓库根 .env */
function readSecret() {
  if (process.env.UNIPUSH_SECRET) return process.env.UNIPUSH_SECRET.trim()
  const envFile = join(repoRoot, '.env')
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*UNIPUSH_SECRET\s*=\s*(\S+)\s*$/)
      if (m) return m[1]
    }
  }
  return ''
}

const secret = readSecret()
if (!secret) {
  console.error('[push:probe] 缺少 UNIPUSH_SECRET（环境变量或仓库根 .env）')
  process.exit(1)
}

const cid = process.argv[2]
if (!cid) {
  console.error('用法：npm run push:probe -- <cid> ["标题"] ["正文"]')
  process.exit(1)
}
const title = process.argv[3] || '鸿蒙推送链路测试'
const content = process.argv[4] || '若你看到这条通知，说明厂商（华为）通道已通'

// payload 固定带 relatedType/relatedId：App 端 resolvePushUrl 依赖它解析跳转
const payload = JSON.stringify({ relatedType: 'event', relatedId: '0' })

// 参与签名的 key 固定 8 个，与 Go 侧 internal/pkg/push/unipush.go 的 signParams 逐字节一致；
// 空值也参与签名（非小米批次这三个字段为空串）。
const signParams = {
  appid: APPID,
  clientids: cid,
  content,
  payload,
  title,
  xm_channel_id: '',
  xm_template_id: '',
  xm_template_param: '',
}
const signStr = Object.keys(signParams)
  .sort()
  .map((k) => `${k}=${signParams[k]}`)
  .join('&')
const sign = createHmac('sha256', secret).update(signStr, 'utf8').digest('hex')

// 请求体里**不带** xm_* 字段（非小米批次；字段为空也会被云函数当成「带了 xm 字段」）
const body = { appid: APPID, clientids: [cid], title, content, payload, sign }

const res = await fetch(CLOUD_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
const text = await res.text()

let out
try {
  out = JSON.parse(text)
} catch {
  console.error('[push:probe] 云函数返回非 JSON：', text)
  process.exit(1)
}

if (out.code !== 0) {
  console.error('[push:probe] 下发失败：', JSON.stringify(out))
  process.exit(1)
}

const r = (out.results || [])[0] || {}
console.log('[push:probe] 已下发')
console.log('  cid       :', cid)
console.log('  taskid    :', r.taskId)
console.log('  request_id:', r.request_id, '  ← 厂商侧关联键（个推后台对账用）')
for (const d of r.delivery || []) {
  console.log('  回执      :', d.cid, '=>', d.status)
}
const mode = r.push_mode || {}
console.log('  下发参数  :', JSON.stringify(mode))
console.log(
  '\n提示：successed_offline = 个推已受理离线任务；设备是否真的收到要看通知栏。',
)
