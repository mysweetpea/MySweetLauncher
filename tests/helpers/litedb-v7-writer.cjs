/**
 * Minimal LiteDB v4 (datafile version 7) writer for tests.
 *
 * Produces a single-collection file readable by electron/modules/core/playnite-litedb.js:
 * header page → collection page → one index page (one node per document) → one data
 * page per document (extend pages when a document does not fit in a page).
 *
 * UUID-shaped strings are stored as BSON Guid (binary subtype 4, .NET byte order),
 * matching how Playnite stores Guid fields.
 */

const PAGE = 4096;
const NO_PAGE = 0xffffffff;
const HEADER_INFO = Buffer.from("** This is a LiteDB file **", "utf8");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function pageBuffer() {
  return Buffer.alloc(PAGE);
}

function writePageHeader(buf, pageID, pageType, itemCount, next = NO_PAGE, prev = NO_PAGE) {
  buf.writeUInt32LE(pageID, 0);
  buf.writeUInt8(pageType, 4);
  buf.writeUInt32LE(prev, 5);
  buf.writeUInt32LE(next, 9);
  buf.writeUInt16LE(itemCount, 13);
  return 25; // content start (bytes 15..24 stay zero)
}

function encodeString(str) {
  const data = Buffer.from(str, "utf8");
  const out = Buffer.alloc(4 + data.length + 1);
  out.writeInt32LE(data.length + 1, 0);
  data.copy(out, 4);
  out[4 + data.length] = 0;
  return out;
}

function encodeCString(str) {
  return Buffer.from(`${str}\0`, "utf8");
}

function guidBytes(uuid) {
  const b = Buffer.from(uuid.replace(/-/g, ""), "hex");
  const out = Buffer.alloc(16);
  out[0] = b[3];
  out[1] = b[2];
  out[2] = b[1];
  out[3] = b[0];
  out[4] = b[5];
  out[5] = b[4];
  out[6] = b[7];
  out[7] = b[6];
  out[8] = b[8];
  out[9] = b[9];
  for (let i = 10; i < 16; i++) out[i] = b[i];
  return out;
}

function encodeElement(key, value) {
  let type;
  let payload;
  if (value === null || value === undefined) {
    type = 0x0a;
    payload = Buffer.alloc(0);
  } else if (typeof value === "boolean") {
    type = 0x08;
    payload = Buffer.from([value ? 1 : 0]);
  } else if (typeof value === "number") {
    if (Number.isInteger(value) && value >= -2147483648 && value <= 2147483647) {
      type = 0x10;
      payload = Buffer.alloc(4);
      payload.writeInt32LE(value, 0);
    } else {
      type = 0x01;
      payload = Buffer.alloc(8);
      payload.writeDoubleLE(value, 0);
    }
  } else if (typeof value === "string") {
    if (UUID_RE.test(value)) {
      type = 0x05;
      payload = Buffer.alloc(5 + 16);
      payload.writeInt32LE(16, 0);
      payload[4] = 0x04;
      guidBytes(value).copy(payload, 5);
    } else {
      type = 0x02;
      payload = encodeString(value);
    }
  } else if (value instanceof Date) {
    type = 0x09;
    payload = Buffer.alloc(8);
    payload.writeBigInt64LE(BigInt(value.getTime()), 0);
  } else if (Array.isArray(value)) {
    type = 0x04;
    payload = encodeDocument(value, true);
  } else if (Buffer.isBuffer(value)) {
    type = 0x05;
    payload = Buffer.alloc(5 + value.length);
    payload.writeInt32LE(value.length, 0);
    value.copy(payload, 5);
  } else if (typeof value === "object") {
    type = 0x03;
    payload = encodeDocument(value, false);
  } else {
    throw new Error(`Unsupported value type: ${typeof value}`);
  }
  return Buffer.concat([Buffer.from([type]), encodeCString(key), payload]);
}

function encodeDocument(doc, isArray = false) {
  const entries = isArray ? doc.map((v, i) => [String(i), v]) : Object.entries(doc);
  const body = Buffer.concat(entries.map(([k, v]) => encodeElement(k, v)));
  const out = Buffer.alloc(4 + body.length + 1);
  out.writeInt32LE(out.length, 0);
  body.copy(out, 4);
  out[out.length - 1] = 0;
  return out;
}

/** Build a complete single-collection LiteDB v7 database buffer. */
function writeLiteDb(collectionName, docs) {
  const pages = [null]; // 0 = header placeholder
  const newPage = buf => {
    pages.push(buf);
    return pages.length - 1;
  };

  // --- collection page (page 1) — head page id of the _id index filled below
  const collection = pageBuffer();
  newPage(collection);
  const collectionPos = (() => {
    let pos = writePageHeader(collection, 1, 2, 0);
    const name = encodeString(collectionName);
    name.copy(collection, pos);
    pos += name.length;
    pos += 12; // free index page list etc.
    // index slot 0: "_id"
    const field = encodeString("_id");
    field.copy(collection, pos);
    pos += field.length;
    collection[pos++] = 1; // unique
    collection.writeUInt32LE(2, pos); // headPageID = index page (page 2)
    pos += 4 + 12;
    // remaining 15 slots: empty field name
    for (let i = 1; i < 16; i++) {
      collection.writeInt32LE(0, pos);
      pos += 4;
      collection[pos++] = 0; // unique
      collection.writeUInt32LE(NO_PAGE, pos);
      pos += 4 + 12;
    }
    return pos;
  })();
  void collectionPos;

  // --- index page (page 2): one node per doc pointing at its data page
  const indexPage = pageBuffer();
  newPage(indexPage);
  let pos = writePageHeader(indexPage, 2, 3, docs.length);
  for (let i = 0; i < docs.length; i++) {
    const dataPageID = 3 + i;
    indexPage.writeUInt16LE(0, pos); // node index (= block index on the data page)
    pos += 2;
    indexPage[pos++] = 1; // levels
    indexPage[pos++] = 0; // slot
    pos += 6 + 6; // prevNode + nextNode
    indexPage.writeUInt16LE(0, pos); // key length
    pos += 2;
    indexPage[pos++] = 0; // data type
    indexPage.writeUInt32LE(dataPageID, pos); // dataBlock pageID
    pos += 4;
    indexPage.writeUInt16LE(0, pos); // dataBlock index
    pos += 2;
    indexPage.writeUInt32LE(NO_PAGE, pos); // prev pageID
    pos += 4;
    indexPage.writeUInt16LE(0, pos);
    pos += 2;
    indexPage.writeUInt32LE(NO_PAGE, pos); // next pageID
    pos += 4;
    indexPage.writeUInt16LE(0, pos);
    pos += 2;
  }

  // --- data pages (3..3+n-1): allocate all first so ids stay 3+i
  const bsons = docs.map(doc => encodeDocument(doc));
  const pendingExtends = [];
  for (let i = 0; i < docs.length; i++) {
    const dataPage = pageBuffer();
    const id = newPage(dataPage);
    if (id !== 3 + i) throw new Error("unexpected page id for data page");
    const start = writePageHeader(dataPage, id, 4, 1);
    let offset = start;
    dataPage.writeUInt16LE(0, offset); // block index
    offset += 2;
    if (bsons[i].length <= 4000) {
      dataPage.writeUInt32LE(NO_PAGE, offset);
      offset += 4;
      dataPage.writeUInt16LE(bsons[i].length, offset);
      offset += 2;
      bsons[i].copy(dataPage, offset);
    } else {
      // payload lives in a chain of extend pages; block data stays empty
      dataPage.writeUInt32LE(0, offset); // patched once the chain exists
      pendingExtends.push({ dataPage, patchOffset: offset, bson: bsons[i] });
      offset += 4;
      dataPage.writeUInt16LE(0, offset);
    }
  }
  // extend pages come after every data page
  for (const pending of pendingExtends) {
    const chunkSize = 4000;
    let firstExtend = null;
    let previousExtend = null;
    for (let chunkStart = 0; chunkStart < pending.bson.length; chunkStart += chunkSize) {
      const chunk = pending.bson.subarray(chunkStart, Math.min(chunkStart + chunkSize, pending.bson.length));
      const extend = pageBuffer();
      const id = newPage(extend);
      if (firstExtend === null) firstExtend = id;
      if (previousExtend !== null) pages[previousExtend].writeUInt32LE(id, 9); // next page id
      writePageHeader(extend, id, 5, chunk.length);
      chunk.copy(extend, 25);
      previousExtend = id;
    }
    pending.dataPage.writeUInt32LE(firstExtend, pending.patchOffset);
  }

  // --- header page (page 0)
  const header = pageBuffer();
  writePageHeader(header, 0, 1, 0);
  HEADER_INFO.copy(header, 25);
  header[52] = 7; // datafile version
  // 53..62 skipped (changeID + freeEmptyPageID + lastPageID)
  header.writeUInt16LE(0, 63); // userVersion
  // 65..84 password (20 zero bytes), 85..100 salt (16 zero bytes)
  header.writeUInt8(1, 101); // collection count
  const nameBuf = Buffer.from(collectionName, "utf8");
  header.writeInt32LE(nameBuf.length, 102);
  nameBuf.copy(header, 106);
  header.writeUInt32LE(1, 106 + nameBuf.length); // collection pageID
  pages[0] = header;

  return Buffer.concat(pages);
}

module.exports = { writeLiteDb, encodeDocument };
