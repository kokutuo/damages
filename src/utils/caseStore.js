/* eslint-disable */

/**
 * 本地案件库 IndexedDB 封装（纯前端、数据不出端）。
 * 仅依赖浏览器原生 indexedDB，不引入第三方库、不发起任何网络请求。
 * 领域结构与不可变更新由 src/engine/caselib.js 负责，本模块只做持久化读写。
 *
 * Schema：
 * - database: damages-case-lib（version 1）
 * - object store: cases，keyPath = "id"
 * - index: updatedAt（按更新时间排序）
 */

const DB_NAME = "damages-case-lib";
const DB_VERSION = 1;
const STORE_CASES = "cases";
const INDEX_UPDATED_AT = "updatedAt";

let dbPromise = null;

function hasIndexedDB() {
  return typeof indexedDB !== "undefined" && !!indexedDB;
}

/**
 * 打开（或复用）案件库连接；失败时统一抛出中文错误，便于 UI 提示。
 * @returns {Promise<IDBDatabase>}
 */
function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (!hasIndexedDB()) {
      reject(new Error("当前浏览器不支持本地存储（IndexedDB），案件库不可用；计息功能不受影响"));
      return;
    }

    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(new Error("本地案件库打开失败：" + (err && err.message ? err.message : err)));
      return;
    }

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_CASES)) {
        const store = db.createObjectStore(STORE_CASES, { keyPath: "id" });
        store.createIndex(INDEX_UPDATED_AT, "updatedAt", { unique: false });
      }
    };

    request.onsuccess = (event) => resolve(event.target.result);
    request.onerror = (event) => {
      const msg = event.target.error && event.target.error.message;
      reject(new Error("本地案件库打开失败：" + (msg || "未知错误")));
    };
    request.onblocked = () => {
      reject(new Error("本地案件库被其他标签页占用，请关闭后重试"));
    };
  });

  // 连接失败后允许后续重试，避免一次性失败永久缓存 rejected 状态
  dbPromise.catch(() => {
    dbPromise = null;
  });

  return dbPromise;
}

function promisifyRequest(request, errorMessage) {
  return new Promise((resolve, reject) => {
    request.onsuccess = (event) => resolve(event.target.result);
    request.onerror = (event) => {
      const msg = event.target.error && event.target.error.message;
      reject(new Error(errorMessage + (msg || "未知错误")));
    };
  });
}

/**
 * 读取全部案件，按更新时间倒序返回。
 * @returns {Promise<Array>}
 */
export async function listCases() {
  const db = await openDB();
  const tx = db.transaction(STORE_CASES, "readonly");
  const cases = await promisifyRequest(
    tx.objectStore(STORE_CASES).index(INDEX_UPDATED_AT).getAll(),
    "读取案件列表失败："
  );
  // 索引默认升序，倒序展示最近更新的案件
  return cases.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * 按 id 读取单个案件；不存在时返回 null。
 * @param {string} id
 * @returns {Promise<object|null>}
 */
export async function getCase(id) {
  const db = await openDB();
  const tx = db.transaction(STORE_CASES, "readonly");
  return promisifyRequest(tx.objectStore(STORE_CASES).get(id), "读取案件失败：");
}

/**
 * 新增或整体覆盖一个案件记录（put 语义）。
 * @param {object} caseRecord caselib.js 产出的案件记录
 * @returns {Promise<object>} 已保存的记录
 */
export async function putCase(caseRecord) {
  if (!caseRecord || !caseRecord.id) {
    throw new Error("保存失败：案件记录缺少 id");
  }
  const db = await openDB();
  const tx = db.transaction(STORE_CASES, "readwrite");
  await promisifyRequest(tx.objectStore(STORE_CASES).put(caseRecord), "保存案件失败：");
  return caseRecord;
}

/**
 * 删除一个案件；目标不存在时 IndexedDB 视为成功。
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteCase(id) {
  const db = await openDB();
  const tx = db.transaction(STORE_CASES, "readwrite");
  await promisifyRequest(tx.objectStore(STORE_CASES).delete(id), "删除案件失败：");
}
