import type { DraftSubmission } from '@/types/submission'
import { getKv, removeKv, setKv } from '@/utils/kv'

/** 页面初始化时固定草稿归属。按调用顺序落盘，提交后的删除需等先前的保存完成。 */
export function createSubmissionDraftStorage(userId: string | number, eventId: string) {
  const generalKey = `submission:draft:v2:${userId}`
  const key = eventId ? `${generalKey}:event_session:${eventId}` : generalKey
  let pending = Promise.resolve()

  function matchesEntry(item: DraftSubmission | null) {
    return item?.target_type === 'event_session' && String(item.target.id) === eventId
  }

  async function restore() {
    await pending
    const saved = await getKv<DraftSubmission>(key)
    if (!eventId || matchesEntry(saved)) return saved
    // 用户也可以先在通用投稿页选择活动，再从该活动的入口继续填写。
    const general = await getKv<DraftSubmission>(generalKey)
    if (!general || !matchesEntry(general)) return null
    await setKv(key, general)
    await removeKv(generalKey)
    return general
  }

  function save(draft: DraftSubmission, step: number) {
    const snapshot = JSON.parse(JSON.stringify({ ...draft, step }))
    pending = pending.then(() => setKv(key, snapshot))
    return pending
  }

  function remove() {
    pending = pending.then(() => removeKv(key))
    return pending
  }

  return { restore, save, remove }
}
