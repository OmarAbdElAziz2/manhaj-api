import { MongoMemoryServer } from "mongodb-memory-server";
import { writeFileSync } from "node:fs";
const s = await MongoMemoryServer.create();
writeFileSync("/tmp/mongo-uri", s.getUri());
console.log("memory mongo at", s.getUri());
process.on("SIGTERM", async () => { await s.stop(); process.exit(0); });
setInterval(() => {}, 1 << 30);
