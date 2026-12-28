// Small pieces the studio panels share.
import { Input } from 'glass-ux/input'
import { NumberField } from 'glass-ux/number-field'
import { Select, type SelectOptions } from 'glass-ux/select'
import { Slider } from 'glass-ux/slider'
import { Switch } from 'glass-ux/switch'
import { useId, useState, type ReactNode } from 'react'
import { clamp } from '~/model/song'

/** The strip of controls along the top of a panel. Its height never changes, so the content below stays put. */
export function PanelBar({ label, children, end }: { label: string; children?: ReactNode; end?: ReactNode }) {
  return (
    <div className="panel-bar" role="group" aria-label={label}>
      <div className="panel-bar-main">{children}</div>
      {end && <div className="panel-bar-end">{end}</div>}
    </div>
  )
}
/** One labelled control. The label column lines up through the panel. */
export function Prop({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="prop" data-wide={wide || undefined}>
      <span className="prop-label">{label}</span>
      <div className="prop-control">{children}</div>
    </div>
  )
}
export interface NumProps {
  label: string
  value: number | undefined
  min: number
  max: number
  step?: number
  unit?: string
  digits?: number
  placeholder?: string
  disabled?: boolean
  /** Undefined when an optional value is cleared. */
  onChange: (value: number | undefined) => void
}
export function Num({ label, value, min, max, step = 1, unit, digits = 3, placeholder, disabled = false, onChange }: NumProps) {
  return (
    <NumberField
      {...{ size: 'sm', width: 'full', min, max, step, steppers: false, disabled }}
      {...(unit ? { unit } : {})}
      {...(placeholder ? { placeholder } : {})}
      format={{ maximumFractionDigits: digits, useGrouping: false }}
      aria-label={label}
      value={value ?? null}
      onValueChange={(v) => onChange(v === null ? undefined : clamp(v, min, max))}
    />
  )
}
export const PropNum = (props: NumProps) => (
  <Prop label={props.label}>
    <Num {...props} />
  </Prop>
)
/** A slider with its number beside it. */
export function PropSlide({
  label, value, min, max, step = 0.01, unit, origin, digits, onChange,
}: Omit<NumProps, 'value' | 'onChange' | 'placeholder'> & { value: number; origin?: number; onChange: (value: number) => void }) {
  const id = useId()
  return (
    <div className="prop" data-slide>
      <span className="prop-label" id={id}>
        {label}
      </span>
      <div className="prop-control">
        <Slider
          {...{ size: 'sm', min, max, step, value, bubble: 'never' }}
          {...(origin === undefined ? {} : { origin })}
          aria-labelledby={id}
          onValueChange={(v) => onChange(v as number)}
        />
        <Num {...{ label, value, min, max, step }} {...(unit ? { unit } : {})} {...(digits === undefined ? {} : { digits })} onChange={(v) => v !== undefined && onChange(v)} />
      </div>
    </div>
  )
}
export function Group({ title, children, end }: { title: string; children: ReactNode; end?: ReactNode }) {
  const id = useId()
  return (
    <section className="prop-group" aria-labelledby={id}>
      <header>
        <h3 id={id}>{title}</h3>
        {end}
      </header>
      {children}
    </section>
  )
}
/** A text setting that applies on Enter or when focus leaves, never on each letter. */
export function PropText({ label, value, placeholder, onCommit }: { label: string; value: string; placeholder?: string; onCommit: (value: string) => unknown }) {
  const [text, setText] = useState<string | null>(null)
  const done = () => {
    if (text !== null && text !== value) onCommit(text)
    setText(null)
  }
  return (
    <Prop label={label}>
      <Input
        {...{ size: 'sm', width: 'full', value: text ?? value }}
        {...(placeholder ? { placeholder } : {})}
        aria-label={label}
        spellCheck={false}
        onValueChange={setText}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setText(null)
        }}
      />
    </Prop>
  )
}
export function PropSelect<V extends string>({
  label, value, options, onChange,
}: { label: string; value: V | null; options: SelectOptions<V>; onChange: (value: V) => void }) {
  return (
    <Prop label={label}>
      <Select {...{ size: 'sm', width: 'full', value, options }} aria-label={label} onValueChange={(v) => v !== null && onChange(v)} />
    </Prop>
  )
}
export const PropSwitch = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) => (
  <Prop label={label}>
    <Switch size="sm" aria-label={label} checked={checked} onCheckedChange={onChange} />
  </Prop>
)
