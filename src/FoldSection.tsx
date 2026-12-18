import { useState, type ComponentProps, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { AutoText } from './AutoText'
import './foldSection.css'

type Props = {
  heading: ReactNode
  headingTag?: 'h2' | 'h3' | 'span'
  preview?: string
  initialOpen?: boolean
  className?: string
  children: ReactNode
}

// Keep fields mounted. Disclosure state belongs to this view, never to the saved question.
export function FoldSection({
  heading,
  headingTag: Title = 'span',
  preview,
  initialOpen = true,
  className = '',
  children,
}: Props) {
  const [open, setOpen] = useState(initialOpen)
  return (
    <details
      className={'fold-section ' + className}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <Title className="fold-title">{heading}</Title>
        <span className="fold-action" aria-hidden="true">
          {open ? 'Collapse' : 'Expand'} <ChevronDown size={16} />
        </span>
        {!open && preview?.trim() && (
          <span className="fold-preview" aria-hidden="true">
            {preview.trim().slice(0, 300)}
          </span>
        )}
      </summary>
      {children}
    </details>
  )
}

export function FoldText({ label, ...field }: ComponentProps<typeof AutoText> & { label: string }) {
  return (
    <FoldSection heading={label} preview={field.value}>
      <AutoText {...field} aria-label={label} />
    </FoldSection>
  )
}
