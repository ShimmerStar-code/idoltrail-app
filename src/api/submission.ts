// 众包上报接口（演出情报）
//
//   POST   /submissions/upload   上传海报图（multipart，字段名 file）
//   POST   /submissions          提交上报
//   GET    /submissions/mine     我的情报列表
//
// 全部需要登录。
import { request } from '@/utils/request'
import { uploadFileWithAuth } from '@/utils/upload'
import { getApiBaseUrl } from '@/utils/apiBase'
import type {
  CreateSubmissionPayload,
  SubmissionListResult,
} from '@/types/submission'

export const submissionApi = {
  /** 投稿图片与头像共用带续期、401 重试的 multipart 通道。 */
  async uploadImage(filePath: string): Promise<string> {
    const data = await uploadFileWithAuth<{ url?: string }>({
      url: getApiBaseUrl() + '/submissions/upload',
      filePath,
      name: 'file',
    })
    if (!data?.url) throw new Error('图片上传失败')
    return data.url
  },

  /**
   * 提交上报。
   *
   * images 必须是 uploadImage 返回的完整 URL。
   *
   * ⚠️ 两种入参：
   *   · 快速上报：只给 title / content / images（老通道，行为不变）；
   *   · 结构化上报：再给 target_type + payload（偶像/场馆/场次等）。
   */
  create(data: CreateSubmissionPayload): Promise<{ id: number; status: string; target_type?: string }> {
    return request<{ id: number; status: string; target_type?: string }>('/submissions', {
      method: 'POST',
      data,
    })
  },

  /**
   * 撤回一条待核实的情报。
   *
   * ⚠️ 只能撤「本人 + 待核实」的：已被采纳的（已进公开库）撤不回来。
   *   服务端会自己校验，这里不做前置判断（避免前后端口径不一致）。
   */
  withdraw(id: number): Promise<{ id: number; status: string }> {
    return request<{ id: number; status: string }>(`/submissions/${id}`, { method: 'DELETE' })
  },

  removeOwn(id: number) {
    return request<{ id: number }>(`/submissions/${id}/record`, { method: 'DELETE' })
  },

  /** 我的情报列表，看自己那条线索有没有被采纳。 */
  mine(page = 1, pageSize = 20): Promise<SubmissionListResult> {
    return request<SubmissionListResult>(`/submissions/mine?page=${page}&page_size=${pageSize}`)
  },
}
