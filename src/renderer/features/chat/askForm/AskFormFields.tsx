import * as React from 'react'
import { choiceDigitIndex, focusChoiceRow } from '@/components/askChoiceKeys'
import { AskChoiceGroup } from '@/components/AskChoiceGroup'
import { InlineStatus } from '@/components/InlineStatus'
import { CardContent } from '@/components/ui/card'
import { RESTING_FOCUS_CLASS } from '@/components/ui/focus-classes'
import { Input } from '@/components/ui/input'
import { NumberField } from '@/components/ui/NumberField'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Textarea } from '@/components/ui/textarea'
import { Markdown } from '../Markdown'
import { markdownToPlainText } from '../markdownPlainText'
import type { AskFieldValue } from './answerPlan'
import type { AskFormChoiceField, AskFormInputField, AskFormSelectField, AskFormTextField } from './parseAskHtml'

type ChoiceValue = Extract<AskFieldValue, { kind: 'choice' }>

/** The question is Markdown (sanitised GFM, the same renderer as the legacy ask card); ", required" sits beside a one-line question and drops below a block such as a table. */
function FieldHeading({ id, question, required }: { id: string; question: string; required: boolean }) {
  const { name, described } = questionLabel(question)
  return (
    <>
      <div id={id} className="flex flex-wrap items-baseline break-words">
        <Markdown id={`${id}-md`} text={question} className="font-medium [&_p]:whitespace-pre-line" chat embedded />
        {required && <span className="text-sm text-muted-foreground">, required</span>}
      </div>
      {described && (
        <span id={`${id}-name`} className="sr-only">
          {name}
        </span>
      )}
    </>
  )
}

const plainText = (markdown: string): string => markdownToPlainText(markdown).replace(/\s+/g, ' ')

/**
 * The short accessible name of a question: its first line of prose, as plain text. A table, code block or long body must not flatten into
 * the control's name, so `described` says the full question belongs in the description instead (#2033).
 */
export function questionLabel(question: string): { name: string; described: boolean } {
  const prose = question
    .trim()
    .split(/\n\s*\n/)
    .find((block) => !/^\s*(\||```)/.test(block))
  const name = plainText(prose?.split('\n')[0] ?? '') || 'Question'
  return { name, described: plainText(question) !== name }
}

/** The ids a control is named and described by: the short name when the question has more than one line of prose, else the heading itself. */
function fieldLabelIds(idPrefix: string, question: string): { labelledBy: string; describedBy: string | undefined } {
  const { described } = questionLabel(question)
  return described ? { labelledBy: `${idPrefix}-heading-name`, describedBy: `${idPrefix}-heading` } : { labelledBy: `${idPrefix}-heading`, describedBy: undefined }
}

function describedByIds(idPrefix: string, question: string, error: string | null | undefined): string | undefined {
  const ids = [fieldLabelIds(idPrefix, question).describedBy, error ? `${idPrefix}-error` : undefined].filter(Boolean)
  return ids.length > 0 ? ids.join(' ') : undefined
}

function FieldError({ id, error }: { id: string; error: string | null | undefined }) {
  return error ? (
    <InlineStatus tone="error" density="compact" id={id} className="p-0 text-sm break-words">
      {error}
    </InlineStatus>
  ) : null
}

/** A number field takes a minus sign only when its range can go below zero. */
export function allowsNegative(min: number | undefined): boolean {
  return min === undefined || min < 0
}

/** Props the text-like controls share: the label, the requirement and the error are tied to the control, not just drawn beside it. */
function controlA11y(idPrefix: string, required: boolean, error: string | null | undefined, question: string) {
  return {
    'aria-labelledby': fieldLabelIds(idPrefix, question).labelledBy,
    'aria-required': required,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedByIds(idPrefix, question, error)
  } as const
}

interface ChoiceFieldProps {
  field: AskFormChoiceField | AskFormSelectField
  value: ChoiceValue
  disabled: boolean
  idPrefix: string
  /** Whether an empty Other box reads as invalid: only after a blocked Submit or leaving the box. */
  showInvalid: boolean
  /** Whether the free-text "Other" row shows; a whole v19 form offers it only where OMP does. Defaults to true. */
  offerOther?: boolean
  error?: string | null
  onChange: (value: ChoiceValue) => void
  /** Focus left the whole field, not just a row inside it. */
  onBlur?: () => void
  onOtherBlur: () => void
}

/** The container takes programmatic focus when every control in the field is disabled; it is never a Tab stop. */
const FIELD_FOCUS_CLASS = `space-y-2 ${RESTING_FOCUS_CLASS}`

export function ChoiceField({ field, value, disabled, idPrefix, showInvalid, offerOther, error, onChange, onBlur, onOtherBlur }: ChoiceFieldProps) {
  const headingId = `${idPrefix}-heading`
  const errorId = `${idPrefix}-error`
  const toggle = (optionValue: string) => {
    const selected = value.selected.includes(optionValue) ? value.selected.filter((entry) => entry !== optionValue) : [...value.selected, optionValue]
    onChange({ ...value, selected })
  }
  const select = (optionValue: string) => onChange({ ...value, selected: [optionValue], otherSelected: false })
  const multi = field.kind === 'checkbox' || (field.kind === 'select' && field.multiple)

  // Digits address this field's options by position, only while focus is inside the field and not in a text box.
  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (disabled) return
    const index = choiceDigitIndex(event, field.options.length)
    const option = index === null ? undefined : field.options[index]
    if (index === null || !option || option.disabled) return
    event.preventDefault()
    if (multi) toggle(option.value)
    else select(option.value)
    focusChoiceRow(event.currentTarget, index)
  }

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <CardContent
      data-ask-field={idPrefix}
      tabIndex={-1}
      className={FIELD_FOCUS_CLASS}
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onBlur?.()
      }}
    >
      <FieldHeading id={headingId} question={field.question} required={field.required} />
      <AskChoiceGroup
        multi={multi}
        options={field.options}
        selected={value.selected}
        otherSelected={value.otherSelected}
        disabled={disabled}
        idPrefix={idPrefix}
        groupLabelledBy={fieldLabelIds(idPrefix, field.question).labelledBy}
        groupRequired={field.required}
        groupInvalid={error ? true : undefined}
        groupDescribedBy={describedByIds(idPrefix, field.question, error)}
        offerOther={offerOther}
        other={{
          visible: value.otherSelected,
          text: value.otherText,
          ariaLabel: `Other answer for ${questionLabel(field.question).name}`,
          invalid: showInvalid && value.otherText.trim().length === 0,
          focusOnShow: true,
          onTextChange: (otherText) => onChange({ ...value, otherText }),
          onBlur: onOtherBlur
        }}
        onSelect={select}
        onToggle={toggle}
        onSelectOther={() => onChange({ ...value, selected: [], otherSelected: true })}
        onToggleOther={() => onChange({ ...value, otherSelected: !value.otherSelected })}
      />
      <FieldError id={errorId} error={error} />
    </CardContent>
  )
}

interface TextFieldProps {
  field: AskFormTextField
  value: string
  disabled: boolean
  idPrefix: string
  error?: string | null
  onChange: (text: string) => void
  onBlur?: () => void
}

export function TextField({ field, value, disabled, idPrefix, error, onChange, onBlur }: TextFieldProps) {
  const shared = {
    value,
    readOnly: disabled,
    'aria-disabled': disabled,
    ...controlA11y(idPrefix, field.required, error, field.question),
    onBlur,
    onChange: (event: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => onChange(event.target.value)
  }
  return (
    <CardContent data-ask-field={idPrefix} tabIndex={-1} className={FIELD_FOCUS_CLASS}>
      <FieldHeading id={`${idPrefix}-heading`} question={field.question} required={field.required} />
      {field.kind === 'textarea' ? <Textarea {...shared} /> : <Input {...shared} />}
      <FieldError id={`${idPrefix}-error`} error={error} />
    </CardContent>
  )
}

interface DropdownFieldProps {
  field: AskFormSelectField
  value: ChoiceValue
  disabled: boolean
  idPrefix: string
  error?: string | null
  onChange: (value: ChoiceValue) => void
  onBlur?: () => void
}

/** A single-choice `<select>`. Items are keyed by position because the dropdown cannot hold an empty option value. */
export function DropdownField({ field, value, disabled, idPrefix, error, onChange, onBlur }: DropdownFieldProps) {
  const picked = field.options.findIndex((option) => value.selected.includes(option.value))
  const [open, setOpen] = React.useState(false)
  const headingId = `${idPrefix}-heading`
  const triggerId = `${idPrefix}-trigger`
  return (
    <CardContent data-ask-field={idPrefix} tabIndex={-1} className={FIELD_FOCUS_CLASS}>
      <FieldHeading id={headingId} question={field.question} required={field.required} />
      {/* While sending the trigger stays focusable (aria-disabled, not disabled) but cannot open or change. */}
      <Select
        value={picked === -1 ? '' : String(picked)}
        open={open && !disabled}
        onOpenChange={(next) => setOpen(next && !disabled)}
        onValueChange={(next) => {
          const option = field.options[Number(next)]
          if (option && !disabled) onChange({ ...value, selected: [option.value] })
        }}
      >
        <SelectTrigger
          id={triggerId}
          {...controlA11y(idPrefix, field.required, error, field.question)}
          // Focus moves into the list while it is open, which is not the user leaving the field.
          onBlur={() => !open && onBlur?.()}
          aria-labelledby={`${fieldLabelIds(idPrefix, field.question).labelledBy} ${triggerId}`}
          aria-disabled={disabled}
          className="w-full"
        >
          <SelectValue placeholder="Choose an option" />
        </SelectTrigger>
        <SelectContent>
          {field.options.map((option, index) => (
            <SelectItem key={index} value={String(index)} disabled={option.disabled === true}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldError id={`${idPrefix}-error`} error={error} />
    </CardContent>
  )
}

interface InputFieldProps {
  field: AskFormInputField
  value: string
  disabled: boolean
  idPrefix: string
  error?: string | null
  onChange: (text: string) => void
  onBlur: () => void
}

/** A number, range, email or url control. The value stays text; `toFormData` turns number and range into numbers. */
export function InputField({ field, value, disabled, idPrefix, error, onChange, onBlur }: InputFieldProps) {
  const a11y = controlA11y(idPrefix, field.required, error, field.question)
  const text = {
    value,
    readOnly: disabled,
    'aria-disabled': disabled,
    ...a11y,
    onBlur,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value)
  }
  const min = field.min ?? 0
  const max = field.max ?? 100
  const asNumber = Number(value)
  let control: React.ReactNode
  if (field.kind === 'number') {
    control = (
      // A column wrapper stretches the field's inline-flex root to the card width.
      <div className="flex flex-col">
        <NumberField {...text} min={field.min} max={field.max} step={field.step} allowNegative={allowsNegative(field.min)} />
      </div>
    )
  } else if (field.kind === 'range') {
    control = (
      <div className="flex items-center gap-2">
        <Slider
          value={Number.isFinite(asNumber) ? asNumber : min}
          min={min}
          max={max}
          step={field.step ?? 1}
          disabled={disabled}
          aria-labelledby={a11y['aria-labelledby']}
          aria-describedby={a11y['aria-describedby']}
          onValueChange={(next) => onChange(String(next))}
          onBlur={onBlur}
        />
        <output aria-hidden="true" className="min-w-8 text-right text-sm tabular-nums">
          {value}
        </output>
      </div>
    )
  } else {
    control = <Input {...text} type={field.kind} autoComplete="off" spellCheck={false} />
  }
  return (
    <CardContent data-ask-field={idPrefix} tabIndex={-1} className={FIELD_FOCUS_CLASS}>
      <FieldHeading id={`${idPrefix}-heading`} question={field.question} required={field.required} />
      {control}
      <FieldError id={`${idPrefix}-error`} error={error} />
    </CardContent>
  )
}
