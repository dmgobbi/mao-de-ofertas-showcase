export const ONBOARDING_KEY = 'mdo:onboarding:v1'

/** Retorna null se o navegador bloquear o armazenamento. */
export function onboardingSeen(): boolean | null {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === '1'
  } catch {
    return null
  }
}

export function markOnboardingSeen() {
  try {
    localStorage.setItem(ONBOARDING_KEY, '1')
  } catch {
    /* modo privado */
  }
}
