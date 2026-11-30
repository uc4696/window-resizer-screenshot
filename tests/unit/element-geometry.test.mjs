import assert from "node:assert/strict"
import { test } from "node:test"

import {
  nextScrollDelta,
  padRect,
  toDevice,
  visibleSlice
} from "../../src/lib/element-geometry.ts"

const VIEW = { width: 1280, height: 720 }

test("画面に収まる要素は、要素の矩形そのものが見えている部分になる", () => {
  assert.deepEqual(visibleSlice({ left: 100, top: 50, width: 400, height: 300 }, VIEW), {
    left: 100,
    top: 50,
    width: 400,
    height: 300,
    localTop: 0
  })
})

test("上にはみ出した要素は、画面の上端から切り、要素の中の位置を localTop で返す", () => {
  assert.deepEqual(visibleSlice({ left: 0, top: -200, width: 500, height: 2000 }, VIEW), {
    left: 0,
    top: 0,
    width: 500,
    height: 720,
    localTop: 200
  })
})

test("横にはみ出す要素は、画面の幅で切る", () => {
  const slice = visibleSlice({ left: -30, top: 0, width: 2000, height: 100 }, VIEW)
  assert.equal(slice.left, 0)
  assert.equal(slice.width, 1280)
})

test("画面の外の要素は null", () => {
  assert.equal(visibleSlice({ left: 0, top: 800, width: 100, height: 100 }, VIEW), null)
  assert.equal(visibleSlice({ left: 0, top: -100, width: 100, height: 100 }, VIEW), null)
})

test("実ピクセルへの変換は始点と終点を別々に丸めるので、隣り合う範囲にすき間ができない", () => {
  const dpr = 1.25
  const a = toDevice(0, 100.4, dpr)
  const b = toDevice(100.4, 50.3, dpr)
  assert.equal(a.start + a.length, b.start)
  assert.deepEqual(toDevice(10, 20, 2), { start: 20, length: 40 })
})

test("次のスクロール量は、撮り終えた位置が画面の上端に来るようにし、overlap だけ重ねる", () => {
  // 要素の上端が画面の上端（0）、720px 撮った → 720 送る
  assert.equal(nextScrollDelta(0, 720, 0), 720)
  // 端数の拡大では 1px 重ねる
  assert.equal(nextScrollDelta(0, 720, 1), 719)
  // 1 枚目で要素が画面の途中（top 100）から始まっていた
  assert.equal(nextScrollDelta(100, 620, 0), 720)
})

test("余白は上下左右に広げ、ページの範囲で止める", () => {
  const bounds = { left: 0, top: -500, right: 1280, bottom: 3000 }
  assert.deepEqual(padRect({ left: 100, top: 50, width: 300, height: 200 }, 10, bounds), {
    left: 90,
    top: 40,
    width: 320,
    height: 220
  })
  // 左はページの左端（0）、上はページの上端（-500）で止まる
  assert.deepEqual(padRect({ left: 5, top: -495, width: 300, height: 200 }, 20, bounds), {
    left: 0,
    top: -500,
    width: 325,
    height: 225
  })
  assert.deepEqual(padRect({ left: 5, top: 5, width: 10, height: 10 }, 0, bounds), {
    left: 5,
    top: 5,
    width: 10,
    height: 10
  })
})
