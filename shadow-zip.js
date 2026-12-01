// ZIP32, store method. Entries use ASCII filenames and can contain UTF-8 text.
(() => {
  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value >>> 0;
  });
  const encoder = new TextEncoder();

  async function pack(entries) {
    const records = [], directory = [];
    let offset = 0, directorySize = 0;
    for (const [filename, value] of entries) {
      const name = encoder.encode(filename);
      const data = typeof value === "string" ? encoder.encode(value) : new Uint8Array(await value.arrayBuffer());
      let sum = 0xffffffff;
      for (const byte of data) sum = (sum >>> 8) ^ crcTable[(sum ^ byte) & 255];
      sum = (sum ^ 0xffffffff) >>> 0;
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(12, 0x21, true);
      local.setUint32(14, sum, true);
      local.setUint32(18, data.byteLength, true);
      local.setUint32(22, data.byteLength, true);
      local.setUint16(26, name.byteLength, true);
      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);
      central.setUint16(6, 20, true);
      central.setUint16(14, 0x21, true);
      central.setUint32(16, sum, true);
      central.setUint32(20, data.byteLength, true);
      central.setUint32(24, data.byteLength, true);
      central.setUint16(28, name.byteLength, true);
      central.setUint32(42, offset, true);
      records.push(local.buffer, name, data);
      directory.push(central.buffer, name);
      offset += local.byteLength + name.byteLength + data.byteLength;
      directorySize += central.byteLength + name.byteLength;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...records, ...directory, end.buffer], { type: "application/zip" });
  }

  globalThis.ShadowZip = { pack };
})();
