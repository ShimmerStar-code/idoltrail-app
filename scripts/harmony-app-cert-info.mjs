#!/usr/bin/env node
/**
 * 从**已签名的鸿蒙 .app 包**里提取签名证书，输出备案需要的指纹与公钥。
 *
 * 用法：
 *   node scripts/harmony-app-cert-info.mjs dist/build/app-harmony/build/outputs/release/app-harmony-release-signed.app
 *
 * 原理：
 *   鸿蒙 App 签名（App Signature V2）在 zip 末尾追加签名块，其中以 DER 存放 X.509 证书链。
 *   本脚本从文件尾部往前扫描可被解析为 X.509 的 DER 片段，提取全部证书并去重。
 *   ⇒ 这里的证书就是**实际给安装包签名**的那张，与 AppGallery Connect 登记的一致，
 *     备案要填的 MD5 / 公钥必须用这里出来的值（而不是从 .cer 手算，避免拿错版本）。
 */
import { X509Certificate, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const file = process.argv[2]
if (!file) {
  console.error('用法: node scripts/harmony-app-cert-info.mjs <signed.app>')
  process.exit(1)
}
const buf = readFileSync(file)
const scanFrom = Math.max(0, buf.length - 1024 * 1024)

const found = new Map()
for (let i = buf.length - 4; i >= scanFrom; i--) {
  if (buf[i] !== 0x30) continue
  const b1 = buf[i + 1]
  let len
  let hdr
  if (b1 < 0x80) {
    len = b1
    hdr = 2
  } else {
    const n = b1 - 0x80
    if (n < 1 || n > 3) continue
    len = 0
    for (let k = 1; k <= n; k++) len = (len << 8) | buf[i + 1 + k]
    hdr = 2 + n
  }
  const total = hdr + len
  if (total < 200 || total > 12000 || i + total > buf.length) continue
  let c
  try {
    c = new X509Certificate(buf.subarray(i, i + total))
  } catch {
    continue
  }
  const sha256 = c.fingerprint256.replace(/:/g, '').toUpperCase()
  if (found.has(sha256)) continue
  found.set(sha256, {
    offset: i,
    cert: c,
    raw: buf.subarray(i, i + total),
  })
}

console.log(`文件: ${file}  (${buf.length} bytes)`)
console.log(`从签名块中提取到 ${found.size} 张证书\n`)
for (const [sha256, { offset, cert }] of found) {
  const md5 = createHash('md5').update(cert.raw).digest('hex').toUpperCase()
  const spki = cert.publicKey.export({ type: 'spki', format: 'der' })
  const point = spki.subarray(spki.length - 65)
  const xy = Buffer.concat([point.subarray(1, 33), point.subarray(33, 65)])
  const _isLeaf = !/^CN=/.test(cert.issuer) || cert.subject === cert.issuer
  const h = (s) => s.toUpperCase().match(/.{2}/g).join(':')
  console.log(`----- offset ${offset} -----`)
  console.log(`subject     : ${cert.subject.replace(/\n/g, ' ')}`)
  console.log(`issuer      : ${cert.issuer.replace(/\n/g, ' ')}`)
  console.log(`valid       : ${cert.validFrom} ~ ${cert.validTo}`)
  console.log(`sigAlg      : ${cert.signatureAlgorithm}   pubKey: ${cert.publicKey.asymmetricKeyType}`)
  console.log(`MD5         : ${md5}`)
  console.log(`MD5(colon)  : ${h(md5)}`)
  console.log(`SHA1        : ${cert.fingerprint}`)
  console.log(`SHA256      : ${sha256}`)
  console.log(`SHA256(cn)  : ${h(sha256)}`)
  console.log(`公钥 SPKI b64: ${spki.toString('base64')}`)
  console.log(`公钥 hex[64B X||Y]   : ${xy.toString('hex').toUpperCase()}`)
  console.log(`公钥 hex[65B 04||X||Y]: ${point.toString('hex').toUpperCase()}`)
  console.log(`公钥指纹(sha256 of SPKI): ${createHash('sha256').update(spki).digest('hex').toUpperCase()}`)
  console.log(`公钥指纹(sha256 of point): ${createHash('sha256').update(point).digest('hex').toUpperCase()}`)
  console.log('')
}
