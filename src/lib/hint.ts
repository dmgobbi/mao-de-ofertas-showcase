/** A dica "arraste para o lado" some para sempre depois do primeiro gesto (Mesa ou Home). */
const HINT_KEY = 'mdo:hint:v1'

export const hintSeen = () => {
  try {
    return localStorage.getItem(HINT_KEY) === '1'
  } catch {
    return false
  }
}

export const markHintSeen = () => {
  try {
    localStorage.setItem(HINT_KEY, '1')
  } catch {
    /* modo privado */
  }
}
