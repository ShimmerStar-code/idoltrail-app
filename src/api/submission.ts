// 众包上报接口（演出情报）
//
//   POST   /submissions/upload   上传海报图（multipart，字段名 file）
//   POST   /submissions          提交上报
//   GET    /submissions/mine     我的上报列表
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

  /** 提交上报。images 必须是 uploadImage 返回的完整 URL。 */
  create(data: CreateSubmissionPayload): Promise<{ id: number; status: string }> {
    return request<{ id: number; status: string }>('/submissions', {
      method: 'POST',
      data,
    })
  },

  /** 我的上报列表，看自己那条线索有没有被采纳。 */
  mine(page = 1, pageSize = 20): Promise<SubmissionListResult> {
    return request<SubmissionListResult>(`/submissions/mine?page=${page}&page_size=${pageSize}`)
  },
}
