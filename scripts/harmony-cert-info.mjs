#!/usr/bin/env node
/**
 * 打印鸿蒙签名证书的「备案信息」：MD5 / SHA-1 / SHA-256 指纹、公钥（SPKI Base64）、主体、有效期
 *
 * 用法：
 *   node scripts/harmony-cert-info.mjs <cert.cer|cert.pem> [更多文件...]
 *   node scripts/harmony-cert-info.mjs harmony-configs/idoltrail-hm-release.cer
 *
 * 说明：
 *   - 只读 .cer / .pem，**不需要私钥口令**（.p12 需要口令，建议先用 DevEco 导出 .cer）
 *   - .cer 里可能拼接多张 PEM 证书（华为公共调试链就是 RootCA/Profile/SigningCA 三张），会逐张列出
 *   - 指纹同时给出「连续十六进制」与「冒号分隔大写」两种格式，备案表单两者都常见
 *   - 标注 OWNER=1 的那张是自己的证书（subject 不含 Huawei）；华为公共链的指纹不能用于备案
 */
import { X509Certificate, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

function splitCerts(buf) {
  const text = buf.toString('utf8')
  const pems = text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)
  if (pems && pems.length) return pems.map((p) => `${p}\n`)
  return [buf]
}

const colon = (hex) => hex.toUpperCase().match(/.{2}/g).join(':')

function describe(pem, index, total) {
  const c = new X509Certificate(pem)
  const md5 = createHash('md5').update(c.raw).digest('hex')
  const spki = c.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const sha1 = c.fingerprint.toUpperCase()
  const sha256 = c.fingerprint256.toUpperCase()
  const isHuawei = /huawei/i.test(c.subject)
  const lines = [
    `----- certificate ${index + 1}/${total} -----`,
    `OWNER      : ${isHuawei ? '0 (华为公共链，不能用于备案)' : '1 (自己的证书 ← 备案填这个)'}`,
    `subject    : ${c.subject}`,
    `issuer     : ${c.issuer}`,
    `validFrom  : ${c.validFrom}`,
    `validTo    : ${c.validTo}`,
    `serialNo   : ${c.serialNumber}`,
    `sigAlg     : ${c.signatureAlgorithm}`,
    `pubKeyAlg  : ${c.publicKey.asymmetricKeyType} ${c.publicKey.asymmetricKeyDetails?.modulusLength ?? ''}`.trim(),
    `MD5(hex)     : ${md5}`,
    `MD5(colon)   : ${colon(md5)}`,
    `SHA1(hex)    : ${sha1.replace(/:/g, '')}`,
    `SHA1(colon)  : ${sha1}`,
    `SHA256(hex)  : ${sha256.replace(/:/g, '')}`,
    `SHA256(colon): ${sha256}`,
    `公钥(SPKI Base64):`,
    ...spki.match(/.{1,64}/g).map((s) => `  ${s}`),
    `公钥(PEM):`,
    ...`-----BEGIN PUBLIC KEY-----
${spki.match(/.{1,64}/g).join('\n')}
-----END PUBLIC KEY-----`.split('\n').map((s) => `  ${s}`),
  ]
  return lines.join('\n')
}

const files = process.argv.slice(2)
if (files.length === 0) {
  console.error('用法: node scripts/harmony-cert-info.mjs <cert.cer|cert.pem> [...]')
  process.exit(1)
}
for (const f of files) {
  console.log(`===== ${f} =====`)
  let buf
  try {
    buf = readFileSync(f)
  } catch (e) {
    console.error(`读取失败: ${e.message}`)
    continue
  }
  const certs = splitCerts(buf)
  certs.forEach((pem, i) => {
    try {
      console.log(describe(pem, i, certs.length))
    } catch (e) {
      console.error(`证书 ${i + 1} 解析失败: ${e.message}`)
    }
    console.log('')
  })
}
