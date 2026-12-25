import { getAccessToken } from '@/utils/storage'
import { assertSession, sessionVersion, refreshSessionIfStale, refreshSessionNow } from '@/utils/request'

type UploadOptions = {
  url: string
  filePath: string
  name: string
  timeout?: number
}

type UploadBody<T> = {
  code: number
  message?: string
  data: T
}

function uploadRaw<T>(options: UploadOptions, token: string): Promise<UploadBody<T>> {
  return new Promise((resolve, reject) => {
    uni.uploadFile({
      url: options.url,
      filePath: options.filePath,
      name: options.name,
      timeout: options.timeout ?? 60000,
      header: { Authorization: 'Bearer ' + token },
      success(res) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const error = new Error(`HTTP ${res.statusCode}`) as Error & { statusCode?: number }
          error.statusCode = res.statusCode
          reject(error)
          return
        }
        try {
          resolve(JSON.parse(res.data) as UploadBody<T>)
        } catch {
          reject(new Error('上传响应格式错误'))
        }
      },
      fail(err) {
        const timedOut = String(err?.errMsg || '').toLowerCase().includes('timeout')
        reject(new Error(timedOut ? '上传超时，请检查网络后重试' : (err?.errMsg ?? '上传失败')))
      },
    })
  })
}

/** multipart 上传：续期 → 上传 → 401 强制刷新并重试一次。 */
export async function uploadFileWithAuth<T>(options: UploadOptions): Promise<T> {
  const version = sessionVersion()
  await refreshSessionIfStale(version)
  assertSession(version)
  let token = getAccessToken()
  if (!token) throw new Error('请先登录')

  try {
    const body = await uploadRaw<T>(options, token)
    assertSession(version)
    if (body.code !== 0) throw new Error(body.message || '上传失败')
    return body.data
  } catch (e) {
    if ((e as Error & { statusCode?: number })?.statusCode !== 401) throw e
    assertSession(version)
    token = await refreshSessionNow(version)
    assertSession(version)
    const body = await uploadRaw<T>(options, token)
    assertSession(version)
    if (body.code !== 0) throw new Error(body.message || '上传失败')
    return body.data
  }
}
