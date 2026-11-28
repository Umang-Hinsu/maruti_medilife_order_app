import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, exists, gt, isNull, lte, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { authLoginLimits, authSessions, users } from "../../db/schema/index.js";

type AuthDatabase<T extends PgQueryResultHKT> = Pick<
  PgDatabase<T>,
  "select" | "insert" | "update" | "delete"
>;
const issuer = "maruti-medilife";
const audience = "maruti-medilife-api";
const accessLifetime = 15 * 60;
const refreshLifetime = 7 * 24 * 60 * 60 * 1000;
const loginWindow = 15 * 60 * 1000;
const maxAttempts = 10;
const dummyHash =
  "$2b$12$sPM4kWNU91KQ7Zs/oNjet.zmGQBwo6RMpGqktKq6RUGLWDf7TJFMu";
const userFields = { id: users.id, username: users.username };
const claimsSchema = z.object({ sub: z.uuid(), sid: z.uuid() });
const refreshSchema = z.string().regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export function createAuthService<T extends PgQueryResultHKT>(
  getDb: () => AuthDatabase<T>,
  secret?: string,
  now = () => new Date(),
) {
  const key = secret ? new TextEncoder().encode(secret) : undefined;

  async function sign(userId: string, sessionId: string, timestamp: Date) {
    if (!key) throw new Error("JWT_SECRET is required for authentication");
    const issuedAt = Math.floor(timestamp.getTime() / 1000);
    return new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(userId)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + accessLifetime)
      .sign(key);
  }

  function refreshMatch(token: string | undefined, timestamp: Date) {
    const parsed = refreshSchema.safeParse(token);
    if (!parsed.success) return;
    const id = z.uuid().safeParse(parsed.data.slice(0, 36));
    if (!id.success) return;
    return and(
      eq(authSessions.id, id.data),
      eq(authSessions.refreshHash, digest(parsed.data)),
      isNull(authSessions.revokedAt),
      gt(authSessions.expiresAt, timestamp),
    );
  }

  return {
    async login(username: string, password: string, ip: string) {
      if (!key) throw new Error("JWT_SECRET is required for authentication");
      const db = getDb();
      const timestamp = now();
      const resetsAt = new Date(timestamp.getTime() + loginWindow);
      const throttleKey = digest(ip);
      await db
        .delete(authLoginLimits)
        .where(lte(authLoginLimits.resetsAt, timestamp));
      const [limit] = await db
        .insert(authLoginLimits)
        .values({
          key: throttleKey,
          attempts: 1,
          resetsAt,
        })
        .onConflictDoUpdate({
          target: authLoginLimits.key,
          set: {
            attempts: sql`least(${authLoginLimits.attempts} + 1, ${maxAttempts + 1})`,
          },
        })
        .returning();
      if (limit.attempts > maxAttempts) {
        return {
          kind: "limited" as const,
          retryAfter: Math.max(
            1,
            Math.ceil((limit.resetsAt.getTime() - timestamp.getTime()) / 1000),
          ),
        };
      }

      const [record] = await db
        .select({
          ...userFields,
          passwordHash: users.passwordHash,
          active: users.active,
        })
        .from(users)
        .where(eq(users.username, username));
      const matches = await bcrypt.compare(
        password,
        record?.passwordHash ?? dummyHash,
      );
      if (!record?.active || !matches) return { kind: "invalid" as const };

      const id = randomUUID();
      const refreshToken = `${id}.${randomBytes(32).toString("base64url")}`;
      const expiresAt = new Date(timestamp.getTime() + refreshLifetime);
      const accessToken = await sign(record.id, id, timestamp);
      await db
        .delete(authSessions)
        .where(lte(authSessions.expiresAt, timestamp));
      await db
        .insert(authSessions)
        .values({
          id,
          userId: record.id,
          expiresAt,
          refreshHash: digest(refreshToken),
        });
      return {
        kind: "ok" as const,
        accessToken,
        refreshToken,
        expiresAt,
        expiresIn: accessLifetime,
        user: { id: record.id, username: record.username },
      };
    },

    async refresh(token: string | undefined) {
      if (!key) throw new Error("JWT_SECRET is required for authentication");
      const timestamp = now();
      const match = refreshMatch(token, timestamp);
      if (!match || !token) return;
      const db = getDb();
      const refreshToken = `${token.slice(0, 36)}.${randomBytes(32).toString("base64url")}`;
      const [session] = await db
        .update(authSessions)
        .set({ refreshHash: digest(refreshToken) })
        .where(
          and(
            match,
            exists(
              db
                .select({ id: users.id })
                .from(users)
                .where(
                  and(
                    eq(users.id, authSessions.userId),
                    eq(users.active, true),
                  ),
                ),
            ),
          ),
        )
        .returning({
          id: authSessions.id,
          userId: authSessions.userId,
          expiresAt: authSessions.expiresAt,
        });
      if (!session) return;
      const accessToken = await sign(session.userId, session.id, timestamp);
      return {
        accessToken,
        refreshToken,
        expiresAt: session.expiresAt,
        expiresIn: accessLifetime,
      };
    },

    async logout(token: string | undefined) {
      const timestamp = now();
      const match = refreshMatch(token, timestamp);
      if (match)
        await getDb()
          .update(authSessions)
          .set({ revokedAt: timestamp })
          .where(match);
    },

    async authenticate(token: string) {
      if (!key) throw new Error("JWT_SECRET is required for authentication");
      const timestamp = now();
      const verified = await jwtVerify(token, key, {
        issuer,
        audience,
        algorithms: ["HS256"],
        typ: "JWT",
        currentDate: timestamp,
        requiredClaims: ["exp", "iat", "sub", "sid"],
      }).catch(() => undefined);
      const claims = claimsSchema.safeParse(verified?.payload);
      if (!claims.success) return;
      const [user] = await getDb()
        .select(userFields)
        .from(users)
        .innerJoin(authSessions, eq(authSessions.userId, users.id))
        .where(
          and(
            eq(users.id, claims.data.sub),
            eq(authSessions.id, claims.data.sid),
            eq(users.active, true),
            isNull(authSessions.revokedAt),
            gt(authSessions.expiresAt, timestamp),
          ),
        );
      return user;
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
