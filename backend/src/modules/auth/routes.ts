import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { currentUser, requireAuth } from "../../middleware/auth.js";
import { authLimiter } from "../../middleware/security.js";
import * as auth from "./service.js";

const Email = z.string().trim().email("Enter a valid email").max(254);
const Password = z.string().min(10, "Use at least 10 characters").max(200);
const DeviceName = z.string().trim().max(100).optional();

export function authRoutes(ctx: AppContext): Router {
  const r = Router();
  r.use(authLimiter);

  r.post("/register", async (req, res) => {
    const body = z.object({ email: Email, password: Password, displayName: z.string().trim().min(1).max(60), deviceName: DeviceName }).parse(req.body);
    res.status(201).json(await auth.register(ctx, body));
  });

  r.post("/login", async (req, res) => {
    const body = z.object({ email: Email, password: z.string().min(1).max(200), deviceName: DeviceName }).parse(req.body);
    res.json(await auth.login(ctx, body));
  });

  r.post("/refresh", async (req, res) => {
    const body = z.object({ refreshToken: z.string().min(10).max(200) }).parse(req.body);
    res.json(await auth.refresh(ctx, body.refreshToken));
  });

  r.post("/logout", async (req, res) => {
    const body = z.object({ refreshToken: z.string().min(10).max(200) }).parse(req.body);
    await auth.logout(ctx, body.refreshToken);
    res.status(204).end();
  });

  r.post("/logout-all", requireAuth(ctx), async (req, res) => {
    await auth.logoutEverywhere(ctx, currentUser(req).id);
    res.status(204).end();
  });

  r.post("/password/forgot", async (req, res) => {
    const body = z.object({ email: Email }).parse(req.body);
    await auth.requestPasswordReset(ctx, body.email);
    res.status(202).json({ message: "If an account exists for that email, a reset link is on its way." });
  });

  r.post("/password/reset", async (req, res) => {
    const body = z.object({ token: z.string().min(10).max(200), newPassword: Password }).parse(req.body);
    await auth.resetPassword(ctx, body.token, body.newPassword);
    res.status(204).end();
  });

  r.post("/password/change", requireAuth(ctx), async (req, res) => {
    const body = z.object({ currentPassword: z.string().min(1).max(200), newPassword: Password }).parse(req.body);
    await auth.changePassword(ctx, currentUser(req).id, body.currentPassword, body.newPassword);
    res.status(204).end();
  });

  return r;
}
