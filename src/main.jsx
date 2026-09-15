import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

import './styles/colors.css'
import './styles/typography.css'
import './styles/spacing.css'
import './styles/shadows.css'
import './styles/breakpoints.css'
import './styles/animations.css'
import './styles/zIndex.css'
import './styles/responsive.css'

// Taken before React mounts, so the hold below measures how long the splash has ACTUALLY been
// on screen rather than how long this module took to get here.
const splashShownAt = performance.now()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)

// The splash markup lives in index.html (see the comment there) so it's part of the first paint;
// removing it is this module's job, since the page's CSP forbids inline scripts.
function dismissSplash() {
  const el = document.getElementById('splash')
  if (!el) return
  el.classList.add('is-hiding')
  el.addEventListener('transitionend', () => el.remove(), { once: true })
  // transitionend never fires if the element is display:none'd by something else, or if the user
  // has motion reduced to the point the transition is skipped — don't leave a full-screen overlay
  // sitting on top of the app because of it.
  setTimeout(() => el.remove(), 900)
}

// Two frames: the first is scheduled before React has committed, the second runs after the app's
// own first paint — so the splash is never pulled away onto a blank white window. The floor on
// top of that keeps a fast boot from flashing the splash in and out faster than the eye can
// resolve it, which looks like a glitch rather than an intro.
const MIN_VISIBLE_MS = 900
requestAnimationFrame(() => requestAnimationFrame(() => {
  setTimeout(dismissSplash, Math.max(0, MIN_VISIBLE_MS - (performance.now() - splashShownAt)))
}))
