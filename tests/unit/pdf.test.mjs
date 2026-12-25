import assert from "node:assert/strict"
import { Buffer } from "node:buffer"
import { test } from "node:test"
import { deflateSync } from "node:zlib"

import { buildPdf, MAX_PAGE_PT, splitPages } from "../../src/lib/pdf.ts"

const page = (width, height) => ({
  width,
  height,
  data: new Uint8Array(deflateSync(Buffer.alloc(width * height * 3, 0x80)))
})

test("上限に収まる画像は 1 ページのまま", () => {
  assert.deepEqual(splitPages(1280, 19200), [{ top: 0, height: 19200 }])
  assert.deepEqual(splitPages(1, 1), [{ top: 0, height: 1 }])
})

test("上限を超える画像だけ、すき間も重なりもなく最小の数に等分する", () => {
  assert.deepEqual(splitPages(1280, 19201), [
    { top: 0, height: 9601 },
    { top: 9601, height: 9600 }
  ])
  for (const height of [20000, 28801, 32000, 40001]) {
    const pages = splitPages(1280, height)
    let bottom = 0
    for (const p of pages) {
      assert.equal(p.top, bottom)
      assert.ok(p.height * 0.75 <= MAX_PAGE_PT)
      bottom += p.height
    }
    assert.equal(bottom, height)
  }
})

test("ページの大きさは 1px = 0.75pt。幅が上限を超えるときは縮める", () => {
  const text = Buffer.from(buildPdf([page(1280, 101)])).toString("latin1")
  assert.match(text, /\/MediaBox \[0 0 960 75\.75\]/)
  const wide = Buffer.from(buildPdf([page(28800, 2)])).toString("latin1")
  assert.match(wide, /\/MediaBox \[0 0 14400 1\]/)
})

test("xref が各オブジェクトの先頭を指し、ページの数と Length が合う", () => {
  const pages = [page(20, 10), page(20, 7)]
  const text = Buffer.from(buildPdf(pages)).toString("latin1")
  const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1])
  const lines = text.slice(xref).split("\n")
  assert.equal(lines[0], "xref")
  assert.equal(lines[1], "0 9")
  for (let n = 1; n <= 8; n++) {
    // xref の 1 行は改行を含めてちょうど 20 バイト
    assert.equal(lines[2 + n].length, 19)
    const offset = Number(lines[2 + n].slice(0, 10))
    assert.ok(text.startsWith(`${n} 0 obj\n`, offset))
  }
  assert.match(text, /\/Kids \[3 0 R 6 0 R\] \/Count 2/)
  for (const p of pages) assert.ok(text.includes(`/Length ${p.data.length} >>`))
})
