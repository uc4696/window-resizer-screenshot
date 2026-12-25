/**
 * 画像を入れた PDF の組み立て。1 ページに 1 枚の画像を、余白なしで置くだけの最小の形にする。
 *
 * 単体テスト（node）から読み込むので、このファイルでは `~lib` などの別名を import しない。
 */

/** 画像 1px の大きさ（pt）。CSS の 96px = 1 インチ = 72pt に合わせ、100% で開くと画面と同じ大きさになる。 */
const PT_PER_PX = 0.75
/** PDF の 1 ページの幅・高さの上限（pt）。Acrobat などはこれを超えるページを開けない。 */
export const MAX_PAGE_PT = 14400

export interface PdfPage {
  /** 画像の大きさ（px）。 */
  width: number
  height: number
  /** 画像の RGB（1px あたり 3 バイト、上の行から順）を zlib 形式で圧縮したもの。 */
  data: Uint8Array
}

/** 画像 1px を何 pt にするか。幅が上限を超えるときだけ縮める。 */
function pointsPerPixel(width: number): number {
  return Math.min(PT_PER_PX, MAX_PAGE_PT / width)
}

/**
 * 画像を縦に分けて、各ページに入れる範囲（px）を返す。ふだんは 1 ページで、
 * 高さが上限を超えるときだけ、必要な最小の数に等分する（最後のページだけが極端に短くならないように）。
 */
export function splitPages(
  width: number,
  height: number
): { top: number; height: number }[] {
  const maxHeight = Math.floor(MAX_PAGE_PT / pointsPerPixel(width))
  const count = Math.max(1, Math.ceil(height / maxHeight))
  return Array.from({ length: count }, (_, i) => {
    const top = Math.round((height * i) / count)
    return { top, height: Math.round((height * (i + 1)) / count) - top }
  })
}

/** PDF の数値。指数表記にせず、余分な 0 を付けない。 */
function num(value: number): string {
  return String(Number(value.toFixed(3)))
}

/** PDF のファイルを作る。 */
export function buildPdf(pages: PdfPage[]): Uint8Array {
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  /** 各オブジェクトの、ファイルの先頭からの位置（番号は 1 から）。 */
  const offsets: number[] = []
  let length = 0
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part
    parts.push(bytes)
    length += bytes.length
  }
  const writeObject = (dict: string, stream?: Uint8Array) => {
    offsets.push(length)
    write(`${offsets.length} 0 obj\n${dict}\n`)
    if (stream) {
      write("stream\n")
      write(stream)
      write("\nendstream\n")
    }
    write("endobj\n")
  }

  write("%PDF-1.4\n")
  // バイナリを含むファイルだと示すコメント（128 以上のバイトを 4 つ以上）
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

  // 番号: 1 = Catalog、2 = Pages、3 から先は 1 ページにつき Page・Contents・画像の 3 つ
  const pageNumber = (i: number) => 3 + i * 3
  writeObject("<< /Type /Catalog /Pages 2 0 R >>")
  const kids = pages.map((_, i) => `${pageNumber(i)} 0 R`).join(" ")
  writeObject(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`)
  pages.forEach((page, i) => {
    const n = pageNumber(i)
    const scale = pointsPerPixel(page.width)
    const width = num(page.width * scale)
    const height = num(page.height * scale)
    const content = encoder.encode(`q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`)
    writeObject(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
        `/Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`
    )
    writeObject(`<< /Length ${content.length} >>`, content)
    writeObject(
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode ` +
        `/Length ${page.data.length} >>`,
      page.data
    )
  })

  const xref = length
  const entries = offsets.map(
    (offset) => `${String(offset).padStart(10, "0")} 00000 n \n`
  )
  write(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${entries.join("")}`)
  write(
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  )

  const file = new Uint8Array(length)
  let position = 0
  for (const part of parts) {
    file.set(part, position)
    position += part.length
  }
  return file
}
