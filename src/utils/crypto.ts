import aesjs from 'aes-js'

function resolveAesKey(key?: string): string {
  const resolved = key || import.meta.env.VITE_AES_KEY || ''
  if (!resolved)
    console.warn('[crypto] VITE_AES_KEY is not configured')

  return resolved
}

function utf8ToBytes(value: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined')
    return new TextEncoder().encode(value)

  const bytes: number[] = []
  for (let i = 0; i < value.length; i++) {
    let code = value.charCodeAt(i)
    if (code < 0x80) {
      bytes.push(code)
    }
    else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    }
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(++i)
      code = 0x10000 + ((code & 0x3ff) << 10) + (next & 0x3ff)
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      )
    }
    else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      )
    }
  }
  return Uint8Array.from(bytes)
}

function bytesToUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined')
    return new TextDecoder().decode(bytes)

  let out = ''
  for (let i = 0; i < bytes.length;) {
    const b0 = bytes[i++]
    if (b0 < 0x80) {
      out += String.fromCharCode(b0)
    }
    else if (b0 < 0xe0) {
      const b1 = bytes[i++]
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f))
    }
    else if (b0 < 0xf0) {
      const b1 = bytes[i++]
      const b2 = bytes[i++]
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f))
    }
    else {
      const b1 = bytes[i++]
      const b2 = bytes[i++]
      const b3 = bytes[i++]
      const code = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)
      const offset = code - 0x10000
      out += String.fromCharCode(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff))
    }
  }
  return out
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof uni !== 'undefined' && typeof uni.arrayBufferToBase64 === 'function') {
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    return uni.arrayBufferToBase64(copy)
  }

  let binary = ''
  for (let i = 0; i < bytes.length; i++)
    binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  if (typeof uni !== 'undefined' && typeof uni.base64ToArrayBuffer === 'function')
    return new Uint8Array(uni.base64ToArrayBuffer(value))

  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++)
    bytes[i] = binary.charCodeAt(i)
  return bytes
}

function pkcs7Pad(data: Uint8Array, blockSize = 16): Uint8Array {
  const pad = blockSize - (data.length % blockSize)
  const out = new Uint8Array(data.length + pad)
  out.set(data)
  out.fill(pad, data.length)
  return out
}

function pkcs7Unpad(data: Uint8Array): Uint8Array {
  if (!data.length)
    return data
  const pad = data[data.length - 1]
  if (pad <= 0 || pad > 16 || pad > data.length)
    return data
  return data.subarray(0, data.length - pad)
}

function createAesEcb(key: string) {
  const keyBytes = utf8ToBytes(key)
  if (![16, 24, 32].includes(keyBytes.length))
    console.warn(`[crypto] AES key length is ${keyBytes.length}, expected 16/24/32 bytes`)
  return new aesjs.ModeOfOperation.ecb(keyBytes)
}

/** Aes-128-ecb 加密（Base64，与原 crypto-js 输出兼容） */
export function encryptAes128(value: string, key?: string) {
  const aesEcb = createAesEcb(resolveAesKey(key))
  const encrypted = aesEcb.encrypt(pkcs7Pad(utf8ToBytes(value)))
  return bytesToBase64(encrypted)
}

/** Aes-128-ecb 解密 */
export function decryptionAes128(value: string, key?: string) {
  try {
    const aesEcb = createAesEcb(resolveAesKey(key))
    const decrypted = pkcs7Unpad(aesEcb.decrypt(base64ToBytes(value)))
    return bytesToUtf8(decrypted)
  }
  catch {
    return JSON.stringify('')
  }
}
