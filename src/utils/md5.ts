import SparkMD5 from 'spark-md5'

/** 字符串 MD5（hex），替代 crypto-js/md5 */
export function md5(value: string): string {
  return SparkMD5.hash(value)
}

/** ArrayBuffer / TypedArray MD5（hex） */
export function md5ArrayBuffer(buffer: ArrayBuffer | ArrayBufferView): string {
  if (!buffer)
    return SparkMD5.ArrayBuffer.hash(new ArrayBuffer(0))
  if (buffer instanceof ArrayBuffer)
    return SparkMD5.ArrayBuffer.hash(buffer)
  if (ArrayBuffer.isView(buffer)) {
    return SparkMD5.ArrayBuffer.hash(
      buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
    )
  }
  // 兜底：避免小程序端偶发非 TypedArray 输入直接抛异常
  return SparkMD5.hash(String(buffer))
}
