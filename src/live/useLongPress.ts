import { useCallback, useEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from 'react'

/**
 * 长按手势：按住约 480ms 触发；移动超过 10px、抬起、离开或取消都会取消。
 * 桌面端右键（contextmenu）也会打开同一菜单（阻止原生菜单）。
 * 同时拦截触屏长按的 contextmenu，避免 Android WebView 弹出系统文本选择菜单。
 */
export function useLongPress(onLongPress: () => void, delay = 480) {
  const timerRef = useRef<number | null>(null)
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const callbackRef = useRef(onLongPress)
  const firedAtRef = useRef(0)
  callbackRef.current = onLongPress

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    startRef.current = null
  }, [])

  const fire = useCallback(() => {
    firedAtRef.current = Date.now()
    callbackRef.current()
  }, [])

  useEffect(() => cancel, [cancel])

  return {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      cancel()
      startRef.current = { x: event.clientX, y: event.clientY }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        startRef.current = null
        fire()
      }, delay)
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const start = startRef.current
      if (!start) return
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (event: ReactMouseEvent<HTMLElement>) => {
      event.preventDefault()
      const pointerType = (event.nativeEvent as PointerEvent | undefined)?.pointerType
      if (pointerType === 'touch') return
      // 触屏长按在部分 WebView 会先触发指针计时器再触发 contextmenu，去重避免重复打开。
      if (Date.now() - firedAtRef.current < 900) return
      cancel()
      fire()
    },
  }
}
