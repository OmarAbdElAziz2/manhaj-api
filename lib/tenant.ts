import { AsyncLocalStorage } from "node:async_hooks";
import type { Schema, Query } from "mongoose";

export interface TenantCtx {
  tenantId: string | null;
  userId: string;
  role: "teacher" | "student" | "parent" | "platform_admin" | "team";
}

const g = globalThis as any;
const als: AsyncLocalStorage<TenantCtx> = g.__mhAls ?? (g.__mhAls = new AsyncLocalStorage<TenantCtx>());

export function runAs<T>(ctx: TenantCtx, fn: () => Promise<T> | T): Promise<T> {
  return als.run(ctx, async () => await fn());
}
export const currentCtx = () => als.getStore();

export function tenantPlugin(schema: Schema) {
  function scoped(this: any) {
    const ctx = currentCtx();
    if (!ctx) { console.log("[tenant] missing ctx in query hook", (this as any)?.model?.modelName, (this as any)?.op); throw new Error("TENANT_CONTEXT_MISSING"); }
    if (ctx.role === "platform_admin") return;
    if (!ctx.tenantId) throw new Error("TENANT_ID_MISSING");
    this.where({ tenantId: ctx.tenantId });
  }
  schema.pre(/^find/, scoped);
  schema.pre("countDocuments", scoped);
  schema.pre("updateOne", scoped);
  schema.pre("updateMany", scoped);
  schema.pre("deleteOne", scoped);
  schema.pre("deleteMany", scoped);
  schema.pre("aggregate", function (next) {
    const ctx = currentCtx();
    if (!ctx) { console.log("[tenant] missing ctx in save hook", (this as any)?.constructor?.modelName); return next(new Error("TENANT_CONTEXT_MISSING")); }
    if (ctx.role !== "platform_admin") {
      const Types = require("mongoose").Types;
      this.pipeline().unshift({ $match: { tenantId: new Types.ObjectId(ctx.tenantId) } });
    }
    next();
  });
  schema.pre("save", function (next) {
    const ctx = currentCtx();
    if (!ctx) { console.log("[tenant] missing ctx in save hook", (this as any)?.constructor?.modelName); return next(new Error("TENANT_CONTEXT_MISSING")); }
    if (!this.get("tenantId")) this.set("tenantId", ctx.tenantId);
    if (ctx.role !== "platform_admin" && String(this.get("tenantId")) !== String(ctx.tenantId))
      return next(new Error(`TENANT_MISMATCH:doc=${this.get("tenantId")}:ctx=${ctx.tenantId}:role=${ctx.role}`));
    next();
  });
  schema.index({ tenantId: 1 });
}
