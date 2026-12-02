import { request } from '@/utils/request'
import { uploadFileWithAuth } from '@/utils/upload'
import { getApiBaseUrl } from '@/utils/apiBase'
import type { AgreementRecord, User } from '@/types/auth'

export const userApi = {
  me(): Promise<User> {
    return request<User>('/user/me')
  },

  updateMe(data: {
    nickname?: string
    avatar_url?: string
    gender?: 0 | 1 | 2
    email?: string
    wechat_id?: string
    birthday?: string      // "YYYY-MM-DD"
    nationality?: string
    bio?: string
    /** 兴趣标签（event_genre code 数组）；传空数组 = 清空 */
    interests?: string[]
  }): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/user/me', { method: 'PATCH', data })
  },

  cancel(): Promise<{ ok: boolean; message: string }> {
    return request<{ ok: boolean; message: string }>('/user/cancel', { method: 'POST' })
  },

  /** 我的协议 / 隐私政策签署记录（同意时间、版本、来源） */
  agreements(page = 1, pageSize = 20): Promise<{ list: AgreementRecord[]; total: number }> {
    return request<{ list: AgreementRecord[]; total: number }>(`/user/agreements?page=${page}&page_size=${pageSize}`)
  },

  // 与投稿共用带 token 续期、401 重试的 multipart 通道。
  uploadAvatar(filePath: string): Promise<{ avatar_url: string }> {
    return uploadFileWithAuth<{ avatar_url: string }>({
      url: getApiBaseUrl() + '/user/avatar/upload',
      filePath,
      name: 'file',
    })
  },
}
