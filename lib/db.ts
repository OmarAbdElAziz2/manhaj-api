import mongoose from "mongoose";

const globalForMongo = globalThis as unknown as { conn?: typeof mongoose; promise?: Promise<typeof mongoose> };

export async function connect(uri = process.env.MONGODB_URI) {
  if (!uri) throw new Error("MONGODB_URI_MISSING");
  if (globalForMongo.conn?.connection?.readyState === 1) return globalForMongo.conn;
  if (!globalForMongo.promise) {
    globalForMongo.promise = mongoose.connect(uri, {
      // في الإنتاج الفهارس موجودة بالفعل — بنطفي بنائها في كل cold start (كان بيضيف ثواني)
      autoIndex: process.env.NODE_ENV !== "production",
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: 10,
      minPoolSize: 1,
    });
  }
  globalForMongo.conn = await globalForMongo.promise;
  return globalForMongo.conn;
}

export async function disconnect() {
  await mongoose.disconnect();
  globalForMongo.conn = undefined;
  globalForMongo.promise = undefined;
}
