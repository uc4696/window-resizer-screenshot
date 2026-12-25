import assert from "node:assert/strict"
import { test } from "node:test"

import {
  buildSettingsFile,
  countPresetOffsets,
  parseSettingsFile
} from "../../src/lib/settings-file.ts"

const RULES = {
  defaults: {
    captureDirName: "Captures",
    language: "auto",
    theme: "auto",
    imageFormat: "png",
    scrollAreaIncludeFrame: false,
    pickPadding: 0,
    keepWindowOnScreen: true,
    customSizeSlots: []
  },
  imageFormats: ["png", "webp", "jpeg"],
  presetIds: ["hd", "vga"],
  delaySeconds: [3, 5, 10],
  minSize: 200,
  maxPickPadding: 50,
  slotCount: 5
}

const DATA = {
  settings: {
    captureDirName: "資料/撮影",
    language: "ja",
    theme: "dark",
    imageFormat: "webp",
    scrollAreaIncludeFrame: true,
    pickPadding: 12,
    keepWindowOnScreen: false,
    customSizeSlots: ["a", "", "b", "", ""]
  },
  sizeMode: "viewport",
  captureDelay: 5,
  customSizes: [
    { id: "a", label: "ブログ用", width: 1200, height: 630, mode: "viewport" },
    {
      id: "b",
      label: "B",
      width: 800,
      height: 600,
      mode: "window",
      offsetWidth: 14,
      offsetHeight: -7
    }
  ],
  presetOffsets: { hd: { window: { offsetWidth: 14, offsetHeight: 7 } } }
}

const parse = (value) =>
  parseSettingsFile(typeof value === "string" ? value : JSON.stringify(value), RULES)

/** 正しいファイルの中身を、edit で一部だけ変えて読む。 */
function parseEdited(edit) {
  const root = JSON.parse(buildSettingsFile(DATA))
  edit(root)
  return parse(root)
}

test("書き出したファイルを読むと、同じ値に戻る", () => {
  const result = parse(buildSettingsFile(DATA))
  assert.equal(result.ok, true)
  assert.deepEqual(result.data, DATA)
})

test("保存先の選択（storageArea）や知らない値は書き出さない", () => {
  const text = buildSettingsFile({
    ...DATA,
    settings: { ...DATA.settings, storageArea: "sync" },
    reviewPrompt: { status: "pending" }
  })
  assert.doesNotMatch(text, /storageArea|reviewPrompt/)
  assert.equal(JSON.parse(text).formatVersion, 1)
})

test("削除済みのサイズを指すショートカットの枠は、書き出しでも読み込みでも空にする", () => {
  const settings = { ...DATA.settings, customSizeSlots: ["gone", "a", "", "", ""] }
  const file = JSON.parse(buildSettingsFile({ ...DATA, settings }))
  assert.deepEqual(file.settings.customSizeSlots, ["", "a", "", "", ""])
  const result = parseEdited((root) => (root.settings.customSizeSlots = ["gone", "a"]))
  assert.deepEqual(result.data.settings.customSizeSlots, ["", "a", "", "", ""])
})

test("壊れたファイル・別のファイルは読まない", () => {
  for (const text of ["", "{", "null", "[]", '"x"', "{}", '{"app":"other"}']) {
    assert.deepEqual(parse(text), { ok: false, error: { reason: "not-settings" } })
  }
})

test("知らない版のファイルは読まない", () => {
  for (const version of [0, 2, "1", undefined]) {
    assert.deepEqual(
      parseEdited((root) => (root.formatVersion = version)),
      { ok: false, error: { reason: "version" } }
    )
  }
})

test("範囲外・型違いの値が 1 つでもあれば、場所を示して読まない", () => {
  const cases = [
    ["settings", (r) => delete r.settings],
    ["customSizes", (r) => (r.customSizes = {})],
    ["presetOffsets", (r) => delete r.presetOffsets],
    ["settings.pickPadding", (r) => (r.settings.pickPadding = 51)],
    ["settings.pickPadding", (r) => (r.settings.pickPadding = "10")],
    ["settings.imageFormat", (r) => (r.settings.imageFormat = "gif")],
    ["settings.language", (r) => (r.settings.language = null)],
    ["settings.captureDirName", (r) => (r.settings.captureDirName = "a/../../b")],
    ["settings.captureDirName", (r) => (r.settings.captureDirName = "C:\\x")],
    ["settings.captureDirName", (r) => (r.settings.captureDirName = "/x")],
    ["settings.customSizeSlots", (r) => (r.settings.customSizeSlots = [1])],
    ["sizeMode", (r) => (r.sizeMode = "screen")],
    ["captureDelay", (r) => (r.captureDelay = 7)],
    ["customSizes[0].width", (r) => (r.customSizes[0].width = 199)],
    ["customSizes[0].height", (r) => (r.customSizes[0].height = 630.5)],
    ["customSizes[1].width", (r) => (r.customSizes[1].width = 1e9)],
    ["customSizes[1].id", (r) => (r.customSizes[1].id = "a")],
    ["customSizes[1].label", (r) => (r.customSizes[1].label = " ")],
    ["customSizes[1].mode", (r) => delete r.customSizes[1].mode],
    ["customSizes[1].offset", (r) => (r.customSizes[1].offsetWidth = 501)],
    [
      "presetOffsets.hd.window",
      (r) => (r.presetOffsets.hd.window = { offsetWidth: 1, offsetHeight: -501 })
    ]
  ]
  for (const [field, edit] of cases) {
    assert.deepEqual(parseEdited(edit), {
      ok: false,
      error: { reason: "invalid", field }
    })
  }
})

test("書かれていない設定は既定値にし、知らない項目とプリセットは無視する", () => {
  const result = parseEdited((root) => {
    root.settings = { theme: "light", future: 1 }
    root.presetOffsets.uhd = { window: { offsetWidth: 1, offsetHeight: 1 } }
    root.extra = true
    delete root.captureDelay
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.data.settings, {
    ...RULES.defaults,
    theme: "light",
    customSizeSlots: ["", "", "", "", ""]
  })
  assert.equal(result.data.captureDelay, 0)
  assert.deepEqual(result.data.presetOffsets, DATA.presetOffsets)
})

test("オフセットの件数は、設定のあるプリセットだけを数える", () => {
  assert.equal(countPresetOffsets(DATA.presetOffsets), 1)
  assert.equal(countPresetOffsets({ hd: {}, vga: {} }), 0)
})
