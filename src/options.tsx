import { useEffect, useRef, useState, type ChangeEvent } from "react"

import { SupportLink } from "~components/SupportLink"
import { COMMAND_NAMES, parseCommand } from "~lib/commands"
import {
  DEFAULT_SETTINGS,
  IMAGE_FORMATS,
  MAX_PICK_PADDING,
  PRESET_GROUPS
} from "~lib/constants"
import { buildSettingsFilename } from "~lib/filename"
import { LANGUAGE_NATIVE_NAMES, setLanguage } from "~lib/i18n"
import { I18nProvider, useI18n } from "~lib/i18n/useI18n"
import { validateOffset } from "~lib/resize"
import {
  buildSettingsFile,
  countPresetOffsets,
  MAX_SETTINGS_FILE_BYTES,
  parseSettingsFile,
  type SettingsFileError
} from "~lib/settings-file"
import {
  getCustomSizes,
  getPortableData,
  getPresetOffsets,
  getSettings,
  migrateCustomSizes,
  normalizePickPadding,
  removePresetOffset,
  replacePortableData,
  resetAllSettings,
  setPresetOffset,
  setSettings,
  SETTINGS_FILE_RULES,
  type Settings
} from "~lib/storage"
import { applyTheme, initTheme } from "~lib/theme"
import type {
  CustomSize,
  ImageFormat,
  LanguageSetting,
  PresetModeOffsets,
  SizeMode,
  ThemeSetting
} from "~lib/types"

import "./options.css"

initTheme()

/** 「設定を保存しました」を出しておく時間（ms）。 */
const SAVED_TOAST_MS = 2000

/** 画面に出す形式の名前。 */
const IMAGE_FORMAT_NAMES: Record<ImageFormat, string> = {
  png: "PNG",
  webp: "WebP",
  jpeg: "JPEG",
  pdf: "PDF"
}

const OFFSET_MODES: { mode: SizeMode; labelKey: "modeWindow" | "modeViewport" }[] = [
  { mode: "window", labelKey: "modeWindow" },
  { mode: "viewport", labelKey: "modeViewport" }
]

/** オフセット入力・エラー状態のキー（プリセットID × モード）。 */
function offsetKey(presetId: string, mode: SizeMode): string {
  return `${presetId}:${mode}`
}

/** 保存済みのオフセットを、入力欄の文字にする（なければ空）。 */
function toOffsetInputs(
  offsets: Record<string, PresetModeOffsets>
): Record<string, { w: string; h: string }> {
  const inputs: Record<string, { w: string; h: string }> = {}
  for (const preset of PRESET_GROUPS.flatMap((g) => g.presets)) {
    for (const { mode } of OFFSET_MODES) {
      const o = offsets[preset.id]?.[mode]
      inputs[offsetKey(preset.id, mode)] = {
        w: o ? String(o.offsetWidth) : "",
        h: o ? String(o.offsetHeight) : ""
      }
    }
  }
  return inputs
}

function OptionsContent() {
  const { t } = useI18n()
  const [settings, setSettingsState] = useState<Settings>(DEFAULT_SETTINGS)
  const [saved, setSaved] = useState(false)
  /** 余白の入力欄の文字（空や範囲外も入力中は許し、離れたときにそろえて保存する）。 */
  const [pickPaddingInput, setPickPaddingInput] = useState("0")
  const [loading, setLoading] = useState(true)
  const [presetOffsets, setPresetOffsets] = useState<Record<string, PresetModeOffsets>>(
    {}
  )
  const [offsetInputs, setOffsetInputs] = useState<
    Record<string, { w: string; h: string }>
  >({})
  const [offsetErrors, setOffsetErrors] = useState<Record<string, string>>({})
  const [resetDone, setResetDone] = useState(false)
  /** 書き出し・読み込みの結果（エラーは赤で出す）。 */
  const [transferResult, setTransferResult] = useState<{
    message: string
    isError: boolean
  } | null>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [commands, setCommands] = useState<chrome.commands.Command[]>([])
  const [customSizes, setCustomSizes] = useState<CustomSize[]>([])

  // ショートカットの割り当ては Chrome の画面で変えるので、戻ってきたときに読み直す
  useEffect(() => {
    const refresh = () => {
      chrome.commands.getAll().then(setCommands)
      getCustomSizes().then(setCustomSizes)
    }
    refresh()
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [])

  useEffect(() => {
    Promise.all([getSettings(), getPresetOffsets()]).then(([s, offsets]) => {
      setSettingsState(s)
      setPickPaddingInput(String(s.pickPadding))
      setPresetOffsets(offsets)
      setOffsetInputs(toOffsetInputs(offsets))
      setLoading(false)
    })
  }, [])

  // 変更はその場で保存するので、保存できたことを少しのあいだ知らせる
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => setSaved(false), SAVED_TOAST_MS)
    return () => clearTimeout(timer)
  }, [saved])

  /** 設定はすべて変更した時点で保存・反映する。 */
  async function handleSave(next: Settings) {
    setSaved(false)
    const prevArea = settings.storageArea
    // 保存を待たずに画面へ反映する（待つと入力欄やラジオボタンが一瞬前の値に戻る）
    setSettingsState(next)
    await setSettings(next)
    if (prevArea !== next.storageArea) {
      await migrateCustomSizes(prevArea, next.storageArea)
    }
    setLanguage(next.language)
    setSaved(true)
  }

  async function handleLanguageChange(language: LanguageSetting) {
    await handleSave({ ...settings, language })
  }

  async function handleThemeChange(theme: ThemeSetting) {
    applyTheme(theme)
    await handleSave({ ...settings, theme })
  }

  /** 画像形式は選択した時点で保存・反映する。 */
  async function handleImageFormatChange(imageFormat: ImageFormat) {
    // 選択の見た目は即時に反映し、保存は続けて行う
    const next = { ...settings, imageFormat }
    setSettingsState(next)
    await handleSave(next)
  }

  /** スクロール範囲の撮影設定は切り替えた時点で保存・反映する。 */
  async function handleIncludeFrameChange(scrollAreaIncludeFrame: boolean) {
    const next = { ...settings, scrollAreaIncludeFrame }
    setSettingsState(next)
    await handleSave(next)
  }

  /** 余白は入力欄を離れたときに、範囲内の整数にそろえて保存する。 */
  async function handlePickPaddingBlur() {
    const pickPadding = normalizePickPadding(pickPaddingInput)
    setPickPaddingInput(String(pickPadding))
    if (pickPadding === settings.pickPadding) return
    await handleSave({ ...settings, pickPadding })
  }

  /** 画面内に収める設定は切り替えた時点で保存・反映する。 */
  async function handleKeepOnScreenChange(keepWindowOnScreen: boolean) {
    const next = { ...settings, keepWindowOnScreen }
    setSettingsState(next)
    await handleSave(next)
  }

  /** ショートカットの枠のカスタムサイズは選んだ時点で保存する。 */
  async function handleSlotChange(slot: number, id: string) {
    const customSizeSlots = settings.customSizeSlots.map((current, i) =>
      i === slot - 1 ? id : current
    )
    const next = { ...settings, customSizeSlots }
    setSettingsState(next)
    await handleSave(next)
  }

  async function handleSaveOffset(presetId: string, mode: SizeMode) {
    const key = offsetKey(presetId, mode)
    const input = offsetInputs[key] ?? { w: "", h: "" }
    setOffsetErrors((prev) => ({ ...prev, [key]: "" }))
    const current = presetOffsets[presetId]?.[mode]

    if (input.w.trim() === "" && input.h.trim() === "") {
      if (!current) return
      const next = await removePresetOffset(presetId, mode)
      setPresetOffsets(next)
      setSaved(true)
      return
    }

    const w = Number(input.w.trim() === "" ? 0 : input.w)
    const h = Number(input.h.trim() === "" ? 0 : input.h)
    const result = validateOffset(w, h)
    if (!result.valid) {
      setOffsetErrors((prev) => ({
        ...prev,
        [key]: result.error ?? t("errInvalidInput")
      }))
      return
    }
    if (current?.offsetWidth === w && current?.offsetHeight === h) return

    const next = await setPresetOffset(presetId, mode, {
      offsetWidth: w,
      offsetHeight: h
    })
    setPresetOffsets(next)
    setSaved(true)
  }

  /** 保存済みの設定を JSON のファイルにしてダウンロードする（ページ内のリンクなので権限は使わない）。 */
  async function handleExport() {
    const text = buildSettingsFile(await getPortableData())
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }))
    const link = document.createElement("a")
    link.href = url
    link.download = buildSettingsFilename()
    link.click()
    // すぐ消すとダウンロードが始まらないことがあるので、少し待つ
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    setTransferResult({ message: t("transferExported"), isError: false })
  }

  function importErrorMessage(error: SettingsFileError): string {
    if (error.reason === "invalid") return t("errImportInvalid", { field: error.field })
    return t(error.reason === "version" ? "errImportVersion" : "errImportNotSettings")
  }

  /** ファイルを検証し、件数を見せて確認を取ってから、今の設定を置き換える。 */
  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // 同じファイルを選び直しても change が起きるように、空に戻しておく
    event.target.value = ""
    if (!file) return
    setTransferResult(null)
    try {
      const parsed =
        file.size > MAX_SETTINGS_FILE_BYTES
          ? { ok: false as const, error: { reason: "not-settings" as const } }
          : parseSettingsFile(await file.text(), SETTINGS_FILE_RULES)
      if (!parsed.ok) {
        setTransferResult({ message: importErrorMessage(parsed.error), isError: true })
        return
      }
      const { data } = parsed
      const current = await getPortableData()
      const summary = t("transferConfirm", {
        file: file.name,
        sizesNow: current.customSizes.length,
        sizes: data.customSizes.length,
        offsetsNow: countPresetOffsets(current.presetOffsets),
        offsets: countPresetOffsets(data.presetOffsets)
      })
      const isSync = settings.storageArea === "sync"
      const confirmed = window.confirm(
        isSync ? `${summary}\n\n${t("transferConfirmSync")}` : summary
      )
      if (!confirmed) return

      await replacePortableData(data)
      const [s, offsets, sizes] = await Promise.all([
        getSettings(),
        getPresetOffsets(),
        getCustomSizes()
      ])
      setLanguage(s.language)
      applyTheme(s.theme)
      setSettingsState(s)
      setPickPaddingInput(String(s.pickPadding))
      setPresetOffsets(offsets)
      setOffsetInputs(toOffsetInputs(offsets))
      setOffsetErrors({})
      setCustomSizes(sizes)
      setTransferResult({ message: t("transferImported"), isError: false })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setTransferResult({ message: t("errImportFailed", { message }), isError: true })
    }
  }

  async function handleFactoryReset() {
    const confirmed = window.confirm(t("resetConfirm"))
    if (!confirmed) return

    await resetAllSettings()
    const [s, offsets] = await Promise.all([getSettings(), getPresetOffsets()])
    setSettingsState(s)
    setPickPaddingInput(String(s.pickPadding))
    setLanguage(s.language)
    applyTheme(s.theme)
    setPresetOffsets(offsets)
    setOffsetInputs({})
    setOffsetErrors({})
    setResetDone(true)
    setSaved(false)
  }

  if (loading) {
    return (
      <main className="options-root">
        <p>{t("loading")}</p>
      </main>
    )
  }

  return (
    <main className="options-root">
      <h1 className="options-title">{t("optionsTitle")}</h1>

      <section className="options-section">
        <label className="options-label" htmlFor="language">
          {t("languageLabel")}
        </label>
        <p className="options-hint">{t("languageHint")}</p>
        <select
          id="language"
          className="options-input"
          value={settings.language}
          onChange={(e) => handleLanguageChange(e.target.value as LanguageSetting)}
        >
          <option value="auto">{t("languageAuto")}</option>
          <option value="ja">{LANGUAGE_NATIVE_NAMES.ja}</option>
          <option value="en">{LANGUAGE_NATIVE_NAMES.en}</option>
        </select>
      </section>

      <section className="options-section">
        <label className="options-label" htmlFor="theme">
          {t("themeLabel")}
        </label>
        <p className="options-hint">{t("themeHint")}</p>
        <select
          id="theme"
          className="options-input"
          value={settings.theme}
          onChange={(e) => handleThemeChange(e.target.value as ThemeSetting)}
        >
          <option value="auto">{t("themeAuto")}</option>
          <option value="light">{t("themeLight")}</option>
          <option value="dark">{t("themeDark")}</option>
        </select>
      </section>

      <section className="options-section">
        <label className="options-label" htmlFor="captureDirName">
          {t("captureDirLabel")}
        </label>
        <p className="options-hint">{t("captureDirHint")}</p>
        <input
          id="captureDirName"
          className="options-input"
          type="text"
          value={settings.captureDirName}
          onChange={(e) => handleSave({ ...settings, captureDirName: e.target.value })}
        />
      </section>

      <section className="options-section">
        <label className="options-label">{t("imageFormatLabel")}</label>
        <p className="options-hint">{t("imageFormatHint")}</p>
        <div className="options-radio-group">
          {IMAGE_FORMATS.map((format) => (
            <label key={format} className="options-radio">
              <input
                type="radio"
                name="imageFormat"
                value={format}
                checked={settings.imageFormat === format}
                onChange={() => handleImageFormatChange(format)}
              />
              {IMAGE_FORMAT_NAMES[format]}
            </label>
          ))}
        </div>
      </section>

      <section className="options-section">
        <label className="options-label">{t("scrollAreaFrameLabel")}</label>
        <p className="options-hint">{t("scrollAreaFrameHint")}</p>
        <label className="options-radio">
          <input
            id="scrollAreaIncludeFrame"
            type="checkbox"
            checked={settings.scrollAreaIncludeFrame}
            onChange={(e) => handleIncludeFrameChange(e.target.checked)}
          />
          {t("scrollAreaFrameCheckbox")}
        </label>
      </section>

      <section className="options-section">
        <label className="options-label" htmlFor="pickPadding">
          {t("pickPaddingLabel")}
        </label>
        <p className="options-hint">{t("pickPaddingHint", { max: MAX_PICK_PADDING })}</p>
        <input
          id="pickPadding"
          className="text-input wh-input"
          type="number"
          min={0}
          max={MAX_PICK_PADDING}
          step={1}
          value={pickPaddingInput}
          onChange={(e) => setPickPaddingInput(e.target.value)}
          onBlur={handlePickPaddingBlur}
        />{" "}
        px
      </section>

      <section className="options-section">
        <label className="options-label">{t("keepOnScreenLabel")}</label>
        <p className="options-hint">{t("keepOnScreenHint")}</p>
        <label className="options-radio">
          <input
            id="keepWindowOnScreen"
            type="checkbox"
            checked={settings.keepWindowOnScreen}
            onChange={(e) => handleKeepOnScreenChange(e.target.checked)}
          />
          {t("keepOnScreenCheckbox")}
        </label>
      </section>

      <section className="options-section" id="shortcuts">
        <label className="options-label">{t("shortcutsLabel")}</label>
        <p className="options-hint">{t("shortcutsHint")}</p>
        <button
          type="button"
          className="options-primary-button"
          onClick={() => chrome.tabs.create({ url: "chrome://extensions/shortcuts" })}
        >
          {t("shortcutsOpen")}
        </button>
        <p className="options-hint shortcuts-slot-hint">{t("shortcutsSlotHint")}</p>
        <div className="shortcut-list">
          {COMMAND_NAMES.map((name) => {
            const command = commands.find((c) => c.name === name)
            const parsed = parseCommand(name)
            const slot = parsed?.kind === "resize-custom" ? parsed.slot : null
            return (
              <div key={name} className="shortcut-row" data-command={name}>
                <span className="shortcut-name">{command?.description ?? name}</span>
                {slot !== null && (
                  <select
                    className="shortcut-slot-select"
                    aria-label={command?.description ?? name}
                    value={
                      customSizes.some((s) => s.id === settings.customSizeSlots[slot - 1])
                        ? settings.customSizeSlots[slot - 1]
                        : ""
                    }
                    onChange={(e) => handleSlotChange(slot, e.target.value)}
                  >
                    <option value="">{t("shortcutsSlotEmpty")}</option>
                    {customSizes.map((size) => (
                      <option key={size.id} value={size.id}>
                        {size.label} ({size.width} x {size.height},{" "}
                        {t(size.mode === "window" ? "modeWindow" : "modeViewport")})
                      </option>
                    ))}
                  </select>
                )}
                {command?.shortcut ? (
                  <kbd className="shortcut-key">{command.shortcut}</kbd>
                ) : (
                  <span className="shortcut-unset">{t("shortcutsNotSet")}</span>
                )}
              </div>
            )
          })}
        </div>
      </section>

      <section className="options-section">
        <label className="options-label">{t("storageLabel")}</label>
        <p className="options-hint">{t("storageHint")}</p>
        <div className="options-radio-group">
          <label className="options-radio">
            <input
              type="radio"
              name="storageArea"
              value="local"
              checked={settings.storageArea === "local"}
              onChange={() => handleSave({ ...settings, storageArea: "local" })}
            />
            {t("storageLocalDefault")}
          </label>
          <label className="options-radio">
            <input
              type="radio"
              name="storageArea"
              value="sync"
              checked={settings.storageArea === "sync"}
              onChange={() => handleSave({ ...settings, storageArea: "sync" })}
            />
            sync
          </label>
        </div>
      </section>

      <section className="options-section">
        <label className="options-label">{t("presetOffsetLabel")}</label>
        <p className="options-hint">{t("presetOffsetHint")}</p>
        {PRESET_GROUPS.map((group) => (
          <div key={group.id} className="offset-preset-group">
            <p className="offset-preset-group-title">{t(group.labelKey)}</p>
            {group.presets.map((preset) => (
              <div key={preset.id} className="offset-preset-item">
                <span className="offset-preset-name">{preset.label}</span>
                {OFFSET_MODES.map(({ mode, labelKey }) => {
                  const key = offsetKey(preset.id, mode)
                  return (
                    <div key={key} className="offset-preset-row">
                      <span className="offset-preset-mode">{t(labelKey)}</span>
                      <input
                        className="text-input wh-input"
                        type="number"
                        placeholder={t("offsetWidthShort")}
                        onBlur={() => handleSaveOffset(preset.id, mode)}
                        value={offsetInputs[key]?.w ?? ""}
                        onChange={(e) =>
                          setOffsetInputs((prev) => ({
                            ...prev,
                            [key]: {
                              ...(prev[key] ?? { w: "", h: "" }),
                              w: e.target.value
                            }
                          }))
                        }
                      />
                      <input
                        className="text-input wh-input"
                        type="number"
                        placeholder={t("offsetHeightShort")}
                        onBlur={() => handleSaveOffset(preset.id, mode)}
                        value={offsetInputs[key]?.h ?? ""}
                        onChange={(e) =>
                          setOffsetInputs((prev) => ({
                            ...prev,
                            [key]: {
                              ...(prev[key] ?? { w: "", h: "" }),
                              h: e.target.value
                            }
                          }))
                        }
                      />
                    </div>
                  )
                })}
                {OFFSET_MODES.some(
                  ({ mode }) => offsetErrors[offsetKey(preset.id, mode)]
                ) && (
                  <p className="error-text">
                    {OFFSET_MODES.map(
                      ({ mode }) => offsetErrors[offsetKey(preset.id, mode)]
                    ).find(Boolean)}
                  </p>
                )}
              </div>
            ))}
          </div>
        ))}
      </section>

      <section className="options-section" id="transfer">
        <label className="options-label">{t("transferLabel")}</label>
        <p className="options-hint">{t("transferHint")}</p>
        <p className="options-hint">{t("transferShortcutsHint")}</p>
        <div className="transfer-buttons">
          <button type="button" className="options-primary-button" onClick={handleExport}>
            {t("transferExport")}
          </button>
          <button
            type="button"
            className="options-primary-button"
            onClick={() => importInputRef.current?.click()}
          >
            {t("transferImport")}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={handleImport}
          />
        </div>
        {transferResult && (
          <p
            className={`transfer-result ${transferResult.isError ? "error-text" : ""}`}
            role={transferResult.isError ? "alert" : "status"}
          >
            {transferResult.message}
          </p>
        )}
      </section>

      <section className="options-section options-danger-section">
        <label className="options-label">{t("resetLabel")}</label>
        <p className="options-hint">{t("resetHint")}</p>
        <button className="options-danger-button" onClick={handleFactoryReset}>
          {t("resetButton")}
        </button>
        {resetDone && <p className="options-saved-text">{t("resetDone")}</p>}
      </section>

      <SupportLink />

      <p className="options-credit">Icons: Tabler Icons (MIT License)</p>

      {saved && (
        <p className="options-saved-toast" role="status">
          {t("settingsSaved")}
        </p>
      )}
    </main>
  )
}

function IndexOptions() {
  return (
    <I18nProvider>
      <OptionsContent />
    </I18nProvider>
  )
}

export default IndexOptions
