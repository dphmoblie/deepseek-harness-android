import { crc32, deflateSync } from 'node:zlib'
import qrcode from './vendor/qrcode.mjs'

function chunk(type, data) {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(data.length)
  header.write(type, 4, 'ascii')
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(data, crc32(header.subarray(4))))
  return Buffer.concat([header, data, checksum])
}

export function pairQrPng(invitation) {
  // 配对码只进入进程内的二维码编码器，输出标准 PNG 和四模块静区。
  const qr = qrcode(0, 'M')
  qr.addData(invitation, 'Byte')
  qr.make()
  const modules = qr.getModuleCount()
  const scale = 4
  const size = (modules + 8) * scale
  const stride = size + 1
  const rows = Buffer.alloc(size * stride, 255)
  for (let line = 0; line < size; line++) rows[line * stride] = 0
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (!qr.isDark(row, col)) continue
      const left = (col + 4) * scale + 1
      const top = (row + 4) * scale
      for (let line = top; line < top + scale; line++) rows.fill(0, line * stride + left, line * stride + left + scale)
    }
  }
  const dimensions = Buffer.alloc(13)
  dimensions.writeUInt32BE(size)
  dimensions.writeUInt32BE(size, 4)
  dimensions[8] = 8
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', dimensions), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
  return `data:image/png;base64,${png.toString('base64')}`
}
