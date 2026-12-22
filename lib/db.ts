import mongoose from "mongoose";

const globalForMongo = globalThis as unknown as { conn?: typeof mongoose; promise?: Promise<typeof mongoose> };

/** عدّاد تشخيصي: كام مرة فتحنا اتصال في نفس الـinstance، وإمتى بدأ */
const stats = (globalThis as any).__mhDbStats ?? ((globalThis as any).__mhDbStats = {
  instance: Math.random().toString(36).slice(2, 8),
  connects: 0,
  startedAt: Date.now(),
  lastConnectMs: 0,
});

export function dbStats() {
  return {
    instance: stats.instance,
    connects: stats.connects,
    uptimeMs: Date.now() - stats.startedAt,
    lastConnectMs: stats.lastConnectMs,
    readyState: (globalThis as any).__mhDbConn?.connection?.readyState ?? null,
  };
}

export async function connect(uri = process.env.MONGODB_URI) {
  if (!uri) throw new Error("MONGODB_URI_MISSING");
  if (globalForMongo.conn?.connection?.readyState === 1) return globalForMongo.conn;
  if (!globalForMongo.promise) {
    const t0 = Date.now();
    stats.connects += 1;
    globalForMongo.promise = mongoose.connect(uri, {
      // في الإنتاج الفهارس موجودة بالفعل — بنطفي بنائها في كل cold start (كان بيضيف ثواني)
      autoIndex: process.env.NODE_ENV !== "production",
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: 10,
      minPoolSize: 1,
    }).then((m) => { stats.lastConnectMs = Date.now() - t0; return m; });
  }
  globalForMongo.conn = await globalForMongo.promise;
  (globalThis as any).__mhDbConn = globalForMongo.conn;
  return globalForMongo.conn;
}

export async function disconnect() {
  await mongoose.disconnect();
  globalForMongo.conn = undefined;
  globalForMongo.promise = undefined;
}
