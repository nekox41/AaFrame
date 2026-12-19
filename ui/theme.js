function applyTheme(value) {
  const light = value === 'light'
  document.documentElement.dataset.theme = light ? 'light' : 'dark'
  const toggle = document.getElementById('theme')
  if (toggle) {
    toggle.title = light ? '切换至深色主题' : '切换至浅色主题'
    toggle.setAttribute('aria-label', toggle.title)
  }
  document.querySelectorAll('[data-palette]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.palette === document.documentElement.dataset.theme))
  })
}
function chooseTheme(value) {
  localStorage.setItem('aa.theme', value)
  applyTheme(value)
}
applyTheme(localStorage.getItem('aa.theme'))
window.addEventListener('storage', event => {
  if (event.key === 'aa.theme' || event.key === null) applyTheme(event.newValue)
})
document.addEventListener('DOMContentLoaded', () => {
  applyTheme(localStorage.getItem('aa.theme'))
  document.getElementById('theme')?.addEventListener('click', () => {
    chooseTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light')
  })
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-palette]')
    if (button) chooseTheme(button.dataset.palette)
  })
})
