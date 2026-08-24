import { useState, useEffect, useRef } from 'react'

// Watches an element's actual rendered width (not a fixed screen-size media query) and reports
// whether it's dropped below a breakpoint — used by the dense gradebook grids to collapse their
// Full Name column into just a student number once there's no longer room to show both without
// horizontal scrolling. Returns the ref to attach to the scrollable grid container.
export function useCompactGrid(breakpointPx = 900) {
  const ref = useRef(null)
  const [compact, setCompact] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect?.width
      if (width !== undefined) setCompact(width < breakpointPx)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [breakpointPx])

  return [ref, compact]
}
