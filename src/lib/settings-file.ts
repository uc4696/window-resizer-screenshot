/**
 * 設定の書き出し・読み込みに使うファイル（JSON）の組み立てと検証。
 * 保存（chrome.storage）には触れない。
 *
 * 単体テスト（node）から読み込むので、このファイルでは `~lib` などの別名を import しない
 * （プリセットの id や上限などの決まりは、呼び出し側が SettingsFileRules で渡す）。
 */
import type {
  CustomSize,
  ImageFormat,
  LanguageSetting,
  PresetModeOffsets,
  PresetOffset,
  SizeMode,
  ThemeSetting
} from "./types"

/** このファイルが resizer の設定であることの印。 */
export const SETTINGS_FILE_APP = "window-viewport-resizer"
/** 形式の版。前の版で読めない形に変えるときだけ上げる（項目を足すだけなら上げない）。 */
export const SETTINGS_FILE_VERSION = 1
/** 読み込むファイルの大きさの上限（バイト）。 */
export const MAX_SETTINGS_FILE_BYTES = 1024 * 1024
/**
 * 読み込めるカスタムサイズの上限（px）。別のディスプレイで作ったサイズも読めるよう、
 * 今のディスプレイとは比べない（大きすぎるサイズは popup で押せなくなる）。
 */
export const MAX_FILE_SIZE_PX = 16384
const MAX_OFFSET = 500

/**
 * 書き出す設定。カスタムサイズの保存先（storageArea）は端末ごとの選択なので含めない
 * （受け取った人の保存先が黙って sync に変わり、ほかの端末のデータまで置き換わるのを防ぐ）。
 */
export interface PortableSettings {
  captureDirName: string
  language: LanguageSetting
  theme: ThemeSetting
  imageFormat: ImageFormat
  scrollAreaIncludeFrame: boolean
  pickPadding: number
  keepWindowOnScreen: boolean
  customSizeSlots: string[]
}

/** 利用者が決めた値の全体。 */
export interface PortableData {
  settings: PortableSettings
  /** popup で最後に選んだサイズ基準。 */
  sizeMode: SizeMode
  /** 遅延撮影の秒数（0 はなし）。 */
  captureDelay: number
  customSizes: CustomSize[]
  presetOffsets: Record<string, PresetModeOffsets>
}

export interface SettingsFileRules {
  defaults: PortableSettings
  imageFormats: readonly string[]
  presetIds: readonly string[]
  delaySeconds: readonly number[]
  minSize: number
  maxPickPadding: number
  slotCount: number
}

/** not-settings: JSON でないか別のファイル / version: 知らない版 / invalid: 値がおかしい（field に場所）。 */
export type SettingsFileError =
  | { reason: "not-settings" }
  | { reason: "version" }
  | { reason: "invalid"; field: string }

export type ParseResult =
  { ok: true; data: PortableData } | { ok: false; error: SettingsFileError }

/** 設定のファイルの中身を作る。決まった項目だけを書き、消えたサイズを指す枠は空にする。 */
export function buildSettingsFile(data: PortableData): string {
  const { settings, customSizes, presetOffsets } = data
  const ids = new Set(customSizes.map((size) => size.id))
  return JSON.stringify(
    {
      app: SETTINGS_FILE_APP,
      formatVersion: SETTINGS_FILE_VERSION,
      settings: {
        captureDirName: settings.captureDirName,
        language: settings.language,
        theme: settings.theme,
        imageFormat: settings.imageFormat,
        scrollAreaIncludeFrame: settings.scrollAreaIncludeFrame,
        pickPadding: settings.pickPadding,
        keepWindowOnScreen: settings.keepWindowOnScreen,
        customSizeSlots: settings.customSizeSlots.map((id) => (ids.has(id) ? id : ""))
      },
      sizeMode: data.sizeMode,
      captureDelay: data.captureDelay,
      customSizes: customSizes.map((size) => ({
        id: size.id,
        label: size.label,
        width: size.width,
        height: size.height,
        mode: size.mode,
        offsetWidth: size.offsetWidth,
        offsetHeight: size.offsetHeight
      })),
      presetOffsets
    },
    null,
    2
  )
}

class InvalidField extends Error {
  field: string
  constructor(field: string) {
    super(field)
    this.field = field
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) throw new InvalidField(field)
  return value
}

/** 書かれていない項目は既定値、書かれていて条件に合わない値はエラーにする。 */
function pick<T>(
  value: unknown,
  fallback: T,
  isValid: (value: unknown) => boolean,
  field: string
): T {
  if (value === undefined) return fallback
  if (!isValid(value)) throw new InvalidField(field)
  return value as T
}

const oneOf = (list: readonly unknown[]) => (value: unknown) => list.includes(value)
const isBoolean = (value: unknown) => typeof value === "boolean"
const isIntegerIn = (min: number, max: number) => (value: unknown) =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max

/** ダウンロードフォルダの外を指す名前（絶対パス・..）は保存に失敗するので受け付けない。 */
function isFolderName(value: unknown): boolean {
  if (typeof value !== "string") return false
  if (/^\s*([\\/]|[a-z]:)/i.test(value)) return false
  return !value.split(/[\\/]/).some((part) => part.trim() === "..")
}

function parseOffset(value: unknown, field: string): PresetOffset {
  const offset = record(value, field)
  const isOffset = isIntegerIn(-MAX_OFFSET, MAX_OFFSET)
  if (!isOffset(offset.offsetWidth) || !isOffset(offset.offsetHeight)) {
    throw new InvalidField(field)
  }
  return {
    offsetWidth: offset.offsetWidth as number,
    offsetHeight: offset.offsetHeight as number
  }
}

function parseCustomSizes(value: unknown, minSize: number): CustomSize[] {
  if (!Array.isArray(value)) throw new InvalidField("customSizes")
  const ids = new Set<string>()
  const isSize = isIntegerIn(minSize, MAX_FILE_SIZE_PX)
  return value.map((item, i) => {
    const field = `customSizes[${i}]`
    const raw = record(item, field)
    const { id, label, width, height, mode } = raw
    if (typeof id !== "string" || id === "" || ids.has(id)) {
      throw new InvalidField(`${field}.id`)
    }
    ids.add(id)
    if (typeof label !== "string" || label.trim() === "") {
      throw new InvalidField(`${field}.label`)
    }
    if (!isSize(width)) throw new InvalidField(`${field}.width`)
    if (!isSize(height)) throw new InvalidField(`${field}.height`)
    if (mode !== "window" && mode !== "viewport") throw new InvalidField(`${field}.mode`)
    const size: CustomSize = {
      id,
      label,
      width: width as number,
      height: height as number,
      mode
    }
    if (raw.offsetWidth !== undefined || raw.offsetHeight !== undefined) {
      const { offsetWidth = 0, offsetHeight = 0 } = raw
      Object.assign(size, parseOffset({ offsetWidth, offsetHeight }, `${field}.offset`))
    }
    return size
  })
}

/** 知らないプリセットの分は読み飛ばす（プリセットが増えた版で書き出したファイルも読めるように）。 */
function parsePresetOffsets(
  value: unknown,
  presetIds: readonly string[]
): Record<string, PresetModeOffsets> {
  const raw = record(value, "presetOffsets")
  const result: Record<string, PresetModeOffsets> = {}
  for (const id of presetIds) {
    if (raw[id] === undefined) continue
    const entry = record(raw[id], `presetOffsets.${id}`)
    const offsets: PresetModeOffsets = {}
    for (const mode of ["window", "viewport"] as const) {
      if (entry[mode] === undefined) continue
      offsets[mode] = parseOffset(entry[mode], `presetOffsets.${id}.${mode}`)
    }
    if (offsets.window || offsets.viewport) result[id] = offsets
  }
  return result
}

/**
 * 設定のファイルを読み、値をすべて検証する。1 つでもおかしければ何も返さない（一部だけは読み込まない）。
 * 同じ版で足された知らない項目は無視し、ない項目は既定値にする。
 */
export function parseSettingsFile(text: string, rules: SettingsFileRules): ParseResult {
  let root: unknown
  try {
    // メモ帳などで保存し直すと付く BOM は、JSON.parse が受け付けないので外す
    root = JSON.parse(text.replace(/^\uFEFF/, ""))
  } catch {
    return { ok: false, error: { reason: "not-settings" } }
  }
  if (!isRecord(root) || root.app !== SETTINGS_FILE_APP) {
    return { ok: false, error: { reason: "not-settings" } }
  }
  if (root.formatVersion !== SETTINGS_FILE_VERSION) {
    return { ok: false, error: { reason: "version" } }
  }
  try {
    const raw = record(root.settings, "settings")
    const { defaults } = rules
    const customSizes = parseCustomSizes(root.customSizes, rules.minSize)
    const ids = new Set(customSizes.map((size) => size.id))
    const slots = pick<string[]>(
      raw.customSizeSlots,
      [],
      (value) =>
        Array.isArray(value) &&
        value.length <= rules.slotCount &&
        value.every((id) => typeof id === "string"),
      "settings.customSizeSlots"
    )
    const captureDirName = pick(
      raw.captureDirName,
      defaults.captureDirName,
      isFolderName,
      "settings.captureDirName"
    )
    return {
      ok: true,
      data: {
        settings: {
          captureDirName,
          language: pick(
            raw.language,
            defaults.language,
            oneOf(["auto", "ja", "en"]),
            "settings.language"
          ),
          theme: pick(
            raw.theme,
            defaults.theme,
            oneOf(["auto", "light", "dark"]),
            "settings.theme"
          ),
          imageFormat: pick(
            raw.imageFormat,
            defaults.imageFormat,
            oneOf(rules.imageFormats),
            "settings.imageFormat"
          ),
          scrollAreaIncludeFrame: pick(
            raw.scrollAreaIncludeFrame,
            defaults.scrollAreaIncludeFrame,
            isBoolean,
            "settings.scrollAreaIncludeFrame"
          ),
          pickPadding: pick(
            raw.pickPadding,
            defaults.pickPadding,
            isIntegerIn(0, rules.maxPickPadding),
            "settings.pickPadding"
          ),
          keepWindowOnScreen: pick(
            raw.keepWindowOnScreen,
            defaults.keepWindowOnScreen,
            isBoolean,
            "settings.keepWindowOnScreen"
          ),
          customSizeSlots: Array.from({ length: rules.slotCount }, (_, i) =>
            ids.has(slots[i]) ? slots[i] : ""
          )
        },
        sizeMode: pick(
          root.sizeMode,
          "window",
          oneOf(["window", "viewport"]),
          "sizeMode"
        ),
        captureDelay: pick(
          root.captureDelay,
          0,
          oneOf([0, ...rules.delaySeconds]),
          "captureDelay"
        ),
        customSizes,
        presetOffsets: parsePresetOffsets(root.presetOffsets, rules.presetIds)
      }
    }
  } catch (error) {
    if (error instanceof InvalidField) {
      return { ok: false, error: { reason: "invalid", field: error.field } }
    }
    throw error
  }
}

/** オフセットを設定したプリセットの数。 */
export function countPresetOffsets(
  presetOffsets: Record<string, PresetModeOffsets>
): number {
  return Object.values(presetOffsets).filter((o) => o.window || o.viewport).length
}
