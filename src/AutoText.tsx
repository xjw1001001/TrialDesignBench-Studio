import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react'
import './autoText.css'

type Props = Omit<ComponentPropsWithoutRef<'textarea'>, 'defaultValue' | 'value'> & {
  value: string
}

// Native field-sizing handles soft wraps, typing, font changes and collapsed details.
// On older browsers remeasure only when the value or available line width changes.
export function AutoText({ value, rows = 2, className = '', ...props }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || window.CSS?.supports('field-sizing', 'content')) return
    let width = 0
    function fit() {
      if (!el?.clientWidth) return
      width = el.clientWidth
      el.style.height = 'auto'
      const border = el.offsetHeight - el.clientHeight
      el.style.height = el.scrollHeight + border + 1 + 'px'
    }
    fit()
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width) fit()
    })
    observer.observe(el)
    document.fonts?.addEventListener('loadingdone', fit)
    return () => {
      observer.disconnect()
      document.fonts?.removeEventListener('loadingdone', fit)
    }
  }, [value, rows])
  return (
    <textarea
      {...props}
      ref={ref}
      value={value}
      rows={rows}
      className={'auto-text ' + className}
      onKeyDown={(e) => {
        if (rows === 1 && e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault()
        props.onKeyDown?.(e)
      }}
      onChange={(e) => {
        if (rows === 1 && /[\r\n]/.test(e.target.value))
          e.target.value = e.target.value.replace(/[\r\n]+/g, ' ')
        props.onChange?.(e)
      }}
    />
  )
}
