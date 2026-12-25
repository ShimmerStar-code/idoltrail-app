import { ref, type Ref } from 'vue'
import { authApi } from '@/api/auth'
import type { useUserStore } from '@/stores/user'
import { getEffectiveAgreementVersion } from '@/utils/agreementContent'
import { sessionVersion } from '@/utils/request'

/** 短信、本机号码与 Apple 登录共享补签流程。只有当前会话补签成功才能执行登录回调。 */
export function useLoginCompletion(userStore: ReturnType<typeof useUserStore>, loginError: Ref<string>) {
  const signingAgreements = ref(false)

  async function finishLogin(resp: { agreement_required: boolean; missing_agreements?: string[] }) {
    const version = sessionVersion()
    if (resp.agreement_required) {
      signingAgreements.value = true
      try {
        if (!resp.missing_agreements?.length) throw new Error('缺少待签协议列表')
        for (const type of resp.missing_agreements) {
          await authApi.acceptAgreement(type, getEffectiveAgreementVersion(type), 'login')
          if (version !== sessionVersion()) return
        }
        userStore.setAgreementOK()
      } catch {
        if (version === sessionVersion()) {
          userStore.clear()
          loginError.value = '协议补签未完成，请检查网络后重试'
        }
        return
      } finally {
        signingAgreements.value = false
      }
    }

    void userStore.notifyLoginSuccess().catch(() => {})
    setTimeout(() => {
      if (version === sessionVersion()) uni.showToast({ title: '登录成功', icon: 'success' })
    }, 400)
  }

  return { signingAgreements, finishLogin }
}
