/** The notice a Markdown (or any) file shows when its bytes are not valid UTF-8 (FR-035): it is never decoded, so it is never editable. */
export const INVALID_UTF8_NOTICE = {
  title: 'Opened read-only',
  description: "This file isn't valid UTF-8, so it can't be edited without changing its bytes."
} as const
