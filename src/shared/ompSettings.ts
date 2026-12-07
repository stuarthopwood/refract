/** Curated agent settings (#691): payloads of `ompSettings.get|set|reset`, mirrored by `src-tauri/src/ipc/omp_settings.rs`. */

export type OmpSettingValue = boolean | number | string;

export interface OmpSettingRow {
  /** The config's value, or the catalogue default when it is absent or invalid. */
  value: OmpSettingValue;
  default: OmpSettingValue;
  /** Also an Advanced token-guard key, so both Settings pages edit the same value. */
  guarded: boolean;
}

export interface OmpSettingsSnapshot {
  /** An absent key means the installed agent does not list it, so its row is hidden. */
  rows: Record<string, OmpSettingRow>;
  /** Dotted key to the Project's scalar text (quotes stripped), or `null` for a non-scalar. */
  projectOverrides: Record<string, string | null>;
  /** Best-effort steps that failed after a write succeeded; always empty on a read. */
  warnings: string[];
}

export type OmpSettingKind = 'toggle' | 'enum' | 'count' | 'text';

export interface OmpSettingOption {
  value: string;
  label: string;
}

export interface OmpSettingInfo {
  key: string;
  label: string;
  group: string;
  kind: OmpSettingKind;
  description: string;
  options?: readonly OmpSettingOption[];
  unit?: string;
  appliesNow?: boolean;
  /** Names an extra control the row hosts beside the value (#475). */
  adornmentId?: string;
}

/** False unless a probe recorded the live effect (FINDINGS item 67), so a row never promises it without evidence. */
export const appliesNow = (info: Pick<OmpSettingInfo, 'appliesNow'>): boolean => info.appliesNow === true;
