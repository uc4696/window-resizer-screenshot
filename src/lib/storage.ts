import { Storage } from "@plasmohq/storage"

import { CUSTOM_SLOT_COUNT, DELAY_SECONDS, normalizeCustomSizeSlots } from "./commands"
import {
  DEFAULT_SETTINGS,
  IMAGE_FORMATS,
  MAX_PICK_PADDING,
  MIN_SIZE,
  SIZE_PRESETS,
  STORAGE_KEYS
} from "./constants"
import type { PortableData, SettingsFileRules } from "./settings-file"
import type {
  CustomSize,
  ImageFormat,
  LanguageSetting,
  PresetModeOffsets,
  PresetOffset,
  SizeMode,
  ThemeSetting
} from "./types"

export interface Settings {
  captureDirName: string
  storageArea: "local" | "sync"
  language: LanguageSetting
  theme: ThemeSetting
  imageFormat: ImageFormat
  scrollAreaIncludeFrame: boolean
  pickPadding: number
  keepWindowOnScreen: boolean
  customSizeSlots: string[]
}

/**
 * 設定（Captureフォルダ名、storageAreaの選択そのもの）は常に local に保存する。
 * これにより「sync を選んだ」という設定自体は端末ローカルに固定され、
 * 実際のデータ（カスタムサイズ）だけを選択された area に保存できる。
 */
const settingsStorage = new Storage({ area: "local" })

/** カスタムサイズ保存用。area は動的に切り替える。 */
let dataStorage = new Storage({ area: DEFAULT_SETTINGS.storageArea })
let currentArea: "local" | "sync" = DEFAULT_SETTINGS.storageArea

function getDataStorage(area: "local" | "sync") {
  if (area !== currentArea) {
    currentArea = area
    dataStorage = new Storage({ area })
  }
  return dataStorage
}

export async function getSettings(): Promise<Settings> {
  const raw = await settingsStorage.get<Settings>(STORAGE_KEYS.settings)
  return {
    captureDirName: raw?.captureDirName || DEFAULT_SETTINGS.captureDirName,
    storageArea: raw?.storageArea || DEFAULT_SETTINGS.storageArea,
    language: raw?.language || DEFAULT_SETTINGS.language,
    // 未設定・不正値は既定（auto: ブラウザに合わせる）に正規化する
    theme: raw?.theme === "light" || raw?.theme === "dark" ? raw.theme : "auto",
    // 未設定・不正値は既定（png）に正規化する
    imageFormat: IMAGE_FORMATS.includes(raw?.imageFormat as ImageFormat)
      ? (raw?.imageFormat as ImageFormat)
      : DEFAULT_SETTINGS.imageFormat,
    // 未設定・不正値は既定（false）に正規化する
    scrollAreaIncludeFrame: raw?.scrollAreaIncludeFrame === true,
    pickPadding: normalizePickPadding(raw?.pickPadding),
    // 未設定・不正値は既定（true: 確認する）に正規化する
    // 未設定・不正値は既定（true: 収める）に正規化する
    keepWindowOnScreen: raw?.keepWindowOnScreen !== false,
    customSizeSlots: normalizeCustomSizeSlots(raw?.customSizeSlots)
  }
}

/** 余白は 0〜MAX_PICK_PADDING の整数にそろえる（未設定・不正値は 0）。 */
export function normalizePickPadding(raw: unknown): number {
  const value = typeof raw === "number" ? raw : Number(raw)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(MAX_PICK_PADDING, Math.round(value))
}

export async function setSettings(settings: Settings): Promise<void> {
  await settingsStorage.set(STORAGE_KEYS.settings, settings)
}

/**
 * 最後に選択したサイズ基準（Window / Viewport）を取得する。
 * 未設定・不正値は "window" に正規化する。常に local に保存される。
 */
export async function getSizeMode(): Promise<SizeMode> {
  const raw = await settingsStorage.get<string>(STORAGE_KEYS.sizeMode)
  return raw === "viewport" ? "viewport" : "window"
}

export async function setSizeMode(mode: SizeMode): Promise<void> {
  await settingsStorage.set(STORAGE_KEYS.sizeMode, mode)
}

/** 遅延撮影の秒数（0 はなし）。撮影後も選んだままにする。不正値は 0 に正規化する。 */
export async function getCaptureDelay(): Promise<number> {
  const raw = await settingsStorage.get<number>(STORAGE_KEYS.captureDelay)
  return DELAY_SECONDS.includes(raw as number) ? (raw as number) : 0
}

export async function setCaptureDelay(seconds: number): Promise<void> {
  await settingsStorage.set(STORAGE_KEYS.captureDelay, seconds)
}

export async function getCustomSizes(): Promise<CustomSize[]> {
  const settings = await getSettings()
  const storage = getDataStorage(settings.storageArea)
  const list = await storage.get<CustomSize[]>(STORAGE_KEYS.customSizes)
  return list || []
}

export async function saveCustomSizes(list: CustomSize[]): Promise<void> {
  const settings = await getSettings()
  const storage = getDataStorage(settings.storageArea)
  await storage.set(STORAGE_KEYS.customSizes, list)
}

export async function addCustomSize(size: CustomSize): Promise<CustomSize[]> {
  const list = await getCustomSizes()
  const next = [...list.filter((s) => s.id !== size.id), size]
  await saveCustomSizes(next)
  return next
}

export async function removeCustomSize(id: string): Promise<CustomSize[]> {
  const list = await getCustomSizes()
  const next = list.filter((s) => s.id !== id)
  await saveCustomSizes(next)
  return next
}

/**
 * プリセットテンプレートごとのオフセット（マージン）設定を取得する。
 * 設定自体は常に local に保存される（storageArea の対象外）。
 */
export async function getPresetOffsets(): Promise<Record<string, PresetModeOffsets>> {
  const raw = await settingsStorage.get<Record<string, unknown>>(
    STORAGE_KEYS.presetOffsets
  )
  const result: Record<string, PresetModeOffsets> = {}
  for (const [id, value] of Object.entries(raw || {})) {
    const v = value as Partial<PresetOffset> & PresetModeOffsets
    if (typeof v?.offsetWidth === "number" && typeof v?.offsetHeight === "number") {
      // 旧形式（モード共通）のデータは、両モードに同じ値を引き継ぐ
      const legacy = { offsetWidth: v.offsetWidth, offsetHeight: v.offsetHeight }
      result[id] = { window: { ...legacy }, viewport: { ...legacy } }
    } else if (v && (v.window || v.viewport)) {
      result[id] = { window: v.window, viewport: v.viewport }
    }
  }
  return result
}

export async function setPresetOffset(
  presetId: string,
  mode: SizeMode,
  offset: PresetOffset
): Promise<Record<string, PresetModeOffsets>> {
  const current = await getPresetOffsets()
  const next = { ...current, [presetId]: { ...current[presetId], [mode]: offset } }
  await settingsStorage.set(STORAGE_KEYS.presetOffsets, next)
  return next
}

export async function removePresetOffset(
  presetId: string,
  mode: SizeMode
): Promise<Record<string, PresetModeOffsets>> {
  const current = await getPresetOffsets()
  const next = { ...current }
  const entry = { ...next[presetId] }
  delete entry[mode]
  if (entry.window || entry.viewport) {
    next[presetId] = entry
  } else {
    delete next[presetId]
  }
  await settingsStorage.set(STORAGE_KEYS.presetOffsets, next)
  return next
}

/**
 * アプリケーションの設定値をすべて初期状態に戻す（ファクトリーリセット）。
 * settings / カスタムサイズ / プリセットオフセットを local・sync 両方から削除し、
 * 既定値を再書き込みする。
 */
export async function resetAllSettings(): Promise<void> {
  await settingsStorage.removeMany([
    STORAGE_KEYS.settings,
    STORAGE_KEYS.presetOffsets,
    STORAGE_KEYS.sizeMode,
    STORAGE_KEYS.captureDelay
  ])

  const localStorage = getDataStorage("local")
  const syncStorage = getDataStorage("sync")
  await Promise.all([
    localStorage.removeItem(STORAGE_KEYS.customSizes),
    syncStorage.removeItem(STORAGE_KEYS.customSizes)
  ])

  await settingsStorage.set(STORAGE_KEYS.settings, DEFAULT_SETTINGS)
  currentArea = DEFAULT_SETTINGS.storageArea
  dataStorage = new Storage({ area: DEFAULT_SETTINGS.storageArea })
}

/** 設定のファイルを読み込むときの決まり（既定値・選べる値・上限）。 */
export const SETTINGS_FILE_RULES: SettingsFileRules = {
  defaults: DEFAULT_SETTINGS,
  imageFormats: IMAGE_FORMATS,
  presetIds: SIZE_PRESETS.map((preset) => preset.id),
  delaySeconds: DELAY_SECONDS,
  minSize: MIN_SIZE,
  maxPickPadding: MAX_PICK_PADDING,
  slotCount: CUSTOM_SLOT_COUNT
}

/** 書き出す値（利用者が決めたもの）をまとめて読む。評価のお願いの記録などの内部の状態は含めない。 */
export async function getPortableData(): Promise<PortableData> {
  const [settings, sizeMode, captureDelay, customSizes, presetOffsets] =
    await Promise.all([
      getSettings(),
      getSizeMode(),
      getCaptureDelay(),
      getCustomSizes(),
      getPresetOffsets()
    ])
  return { settings, sizeMode, captureDelay, customSizes, presetOffsets }
}

/**
 * 読み込んだ値で今の内容を置き換える。保存先（storageArea）は今のままにする。
 * sync は容量の上限で失敗することがあるので、カスタムサイズを先に保存し、
 * 途中で失敗したら元に戻して、一部だけが変わった状態を残さない。
 */
export async function replacePortableData(data: PortableData): Promise<void> {
  const [{ storageArea }, previousSizes] = await Promise.all([
    getSettings(),
    getCustomSizes()
  ])
  await saveCustomSizes(data.customSizes)
  try {
    await settingsStorage.setMany({
      [STORAGE_KEYS.settings]: { ...data.settings, storageArea },
      [STORAGE_KEYS.sizeMode]: data.sizeMode,
      [STORAGE_KEYS.captureDelay]: data.captureDelay,
      [STORAGE_KEYS.presetOffsets]: data.presetOffsets
    })
  } catch (error) {
    await saveCustomSizes(previousSizes)
    throw error
  }
}

/**
 * storageArea 切り替え時、既存のカスタムサイズを新しい area にも複製する
 * （データの引っ越し）。設定自体は常に local に保存されるため、
 * この関数呼び出し前後で getSettings() の値は呼び出し側で更新すること。
 */
export async function migrateCustomSizes(
  fromArea: "local" | "sync",
  toArea: "local" | "sync"
): Promise<void> {
  if (fromArea === toArea) return
  const fromStorage = getDataStorage(fromArea)
  const list = await fromStorage.get<CustomSize[]>(STORAGE_KEYS.customSizes)
  if (list && list.length > 0) {
    const toStorage = getDataStorage(toArea)
    await toStorage.set(STORAGE_KEYS.customSizes, list)
  }
}
