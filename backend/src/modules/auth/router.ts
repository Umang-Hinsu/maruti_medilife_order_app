import { isIP } from "node:net";
import {
  Router,
  type CookieOptions,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { loginSchema } from "./credentials.js";
import type { AuthService } from "./service.js";

export function requireAuthentication(service: AuthService): RequestHandler {
  return async (req, res, next) => {
    const token = /^Bearer ([^\s]+)$/i.exec(
      req.get("authorization") ?? "",
    )?.[1];
    const user = token ? await service.authenticate(token) : undefined;
    if (!user) {
      sendError(res, 401, "UNAUTHENTICATED", "Authentication required");
      return;
    }
    res.locals.user = user;
    next();
  };
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
) {
  res.status(status).json({ error: { code, message } });
}

export function createAuthRouter(
  service: AuthService,
  origin: string | undefined,
  secure: boolean,
) {
  const router = Router();
  const cookieName = secure ? "__Host-maruti-refresh" : "maruti-refresh";
  const cookie: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite: secure ? "none" : "lax",
    path: "/",
    partitioned: secure,
  };

  function refreshCookie(req: Request) {
    const cookies =
      req
        .get("cookie")
        ?.split(";")
        .map((entry) => entry.trim()) ?? [];
    const matching = cookies.filter((entry) =>
      entry.startsWith(`${cookieName}=`),
    );
    return matching.length === 1
      ? matching[0].slice(cookieName.length + 1)
      : undefined;
  }

  const csrf: RequestHandler = (req, res, next) => {
    if (
      !origin ||
      req.get("origin") !== origin ||
      req.get("x-csrf-protection") !== "1"
    ) {
      sendError(
        res,
        403,
        "CSRF_REJECTED",
        "Request origin or CSRF header is invalid",
      );
      return;
    }
    next();
  };

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.post("/login", csrf, async (req, res) => {
    const input = loginSchema.safeParse(req.body);
    if (!input.success) {
      sendError(
        res,
        400,
        "INVALID_CREDENTIALS_INPUT",
        "Provide a valid username and password",
      );
      return;
    }
    const forwarded =
      process.env.VERCEL === "1"
        ? req.get("x-vercel-forwarded-for")
        : undefined;
    const ip = forwarded && isIP(forwarded) ? forwarded : (req.ip ?? "unknown");
    const result = await service.login(
      input.data.username,
      input.data.password,
      ip,
    );
    if (result.kind === "limited") {
      res.set("Retry-After", String(result.retryAfter));
      sendError(res, 429, "RATE_LIMITED", "Too many login attempts");
      return;
    }
    if (result.kind === "invalid") {
      sendError(
        res,
        401,
        "INVALID_CREDENTIALS",
        "Invalid username or password",
      );
      return;
    }
    const { accessToken, expiresIn, refreshToken, expiresAt, user } = result;
    res
      .cookie(cookieName, refreshToken, { ...cookie, expires: expiresAt })
      .json({ data: { accessToken, expiresIn, user } });
  });

  router.get("/me", requireAuthentication(service), (_req, res) => {
    res.json({ data: res.locals.user });
  });

  router.post("/refresh", csrf, async (req, res) => {
    const result = await service.refresh(refreshCookie(req));
    if (!result) {
      sendError(res, 401, "UNAUTHENTICATED", "Authentication required");
      return;
    }
    const { accessToken, expiresIn, refreshToken, expiresAt } = result;
    res
      .cookie(cookieName, refreshToken, { ...cookie, expires: expiresAt })
      .json({ data: { accessToken, expiresIn } });
  });

  router.post("/logout", csrf, async (req, res) => {
    await service.logout(refreshCookie(req));
    res.clearCookie(cookieName, cookie).status(204).end();
  });

  return router;
}
