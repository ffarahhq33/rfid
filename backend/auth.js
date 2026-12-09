const { randomBytes } = require("node:crypto");
const { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const session = require("express-session");
const { correctionPath } = require("./station/station0/registration-service");

const machinePosts = new Set([
  "/api/device-health/heartbeat",
  "/api/station0/reader/scan",
  "/api/station1/receive",
  "/api/station2/scan/reader",
  "/api/station2/reader/heartbeat",
  "/api/station3/scan",
]);

const operatorReads = new Set([
  "/api/station0/status",
  "/api/station0/reader/latest",
  "/api/station0/registrations",
  "/api/station1/inventory",
]);

function installAuth(app, testing) {
  let configured;
  if (testing) {
    const configPath = path.join(__dirname, ".env.testing.local");
    const settings = existsSync(configPath) ? require("dotenv").parse(readFileSync(configPath)) : {};
    const username = settings.ROLLFLOW_TEST_OPERATOR_USERNAME || "operator";
    if (username === "tester") throw new Error("Choose a different testing operator username.");
    configured = {
      tester: bcrypt.hashSync("RollFlow-Laptop-2026", 12),
      [username]: {
        hash: settings.ROLLFLOW_TEST_OPERATOR_HASH || bcrypt.hashSync("RollFlow-Operator-2026", 12),
        role: "operator",
      },
    };
    if (settings.ROLLFLOW_TEST_MANAGEMENT_USERNAME && settings.ROLLFLOW_TEST_MANAGEMENT_HASH) {
      const manager = settings.ROLLFLOW_TEST_MANAGEMENT_USERNAME;
      if (Object.hasOwn(configured, manager)) throw new Error("Choose a distinct management username.");
      configured[manager] = settings.ROLLFLOW_TEST_MANAGEMENT_HASH;
    }
  } else {
    configured = JSON.parse(process.env.ROLLFLOW_USERS_JSON || "{}");
  }
  const accounts = new Map(Object.entries(configured).map(([user, value]) => [
    user, typeof value === "string" ? { hash: value, role: "full" } : value,
  ]));
  const accountsFile = process.env.ROLLFLOW_MANAGED_ACCOUNTS_FILE ||
    path.join(__dirname, testing ? ".env.managed-testing.json" : ".env.managed-live.json");
  const managedAccounts = new Map(Object.entries(
    existsSync(accountsFile) ? JSON.parse(readFileSync(accountsFile, "utf8")) : {},
  ));
  for (const [username, account] of managedAccounts) {
    if (accounts.has(username)) throw new Error(`Duplicate configured RollFlow account: ${username}`);
    accounts.set(username, account);
  }
  const secret = testing ? randomBytes(32).toString("hex") : process.env.ROLLFLOW_SESSION_SECRET;
  if (!secret || secret.length < 32 || !accounts.size ||
      [...accounts].some(([user, account]) => !user.trim() ||
        !["full", "operator"].includes(account?.role) ||
        typeof account.hash !== "string" || !/^\$2[aby]\$(1[2-4])\$[./A-Za-z0-9]{53}$/.test(account.hash))) {
    throw new Error("Configure ROLLFLOW_USERS_JSON with bcrypt hashes (cost 12–14) and ROLLFLOW_SESSION_SECRET (at least 32 characters).");
  }

  const name = testing ? "rollflow-test.sid" : "__Host-rollflow.sid";
  const cookie = { httpOnly: true, secure: !testing, sameSite: "lax", path: "/" };
  const origin = testing
    ? `http://127.0.0.1:${process.env.ROLLFLOW_TEST_PORT || 5175}`
    : process.env.ROLLFLOW_ORIGIN;
  if (!testing && (!origin || new URL(origin).protocol !== "https:" || new URL(origin).origin !== origin)) {
    throw new Error("Set ROLLFLOW_ORIGIN to the live HTTPS origin, without a trailing slash.");
  }
  const allowedOrigins = new Set([origin]);
  if (testing) allowedOrigins.add(`http://localhost:${process.env.ROLLFLOW_TEST_PORT || 5175}`);
  if (!testing) app.set("trust proxy", "loopback");
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api", session({
    name, secret, resave: false, saveUninitialized: false,
    cookie: { ...cookie, maxAge: 8 * 60 * 60 * 1000 },
  }));

  const attempts = new Map();
  const windowMs = 15 * 60 * 1000;
  setInterval(() => {
    for (const [ip, entry] of attempts) {
      if (entry.until <= Date.now()) attempts.delete(ip);
    }
  }, windowMs).unref();
  const dummyHash = bcrypt.hashSync(randomBytes(24).toString("hex"), 12);
  const roleFor = (req) => accounts.get(req.session.user)?.role || null;
  const isAccountAdmin = (req) => req.session.user === "admin" && roleFor(req) === "full";

  app.get("/api/auth/session", (req, res) => {
    const role = roleFor(req);
    res.json({ user: role ? req.session.user : null, role, environment: testing ? "testing" : "live" });
  });
  app.post("/api/auth/login", async (req, res, next) => {
    if (!allowedOrigins.has(req.get("origin")) || !req.is("application/json")) return res.sendStatus(403);
    if (!testing && !req.secure) return res.sendStatus(403);
    const { username, password } = req.body || {};
    if (typeof username !== "string" || username.length > 128 ||
        typeof password !== "string" || !password || Buffer.byteLength(password) > 72) {
      return res.status(400).json({ message: "Enter a username and a password of up to 72 bytes." });
    }
    const entry = attempts.get(req.ip);
    const current = entry?.until > Date.now() ? entry : { count: 0, until: Date.now() + windowMs };
    if (current.count >= 10) return res.status(429).json({ message: "Too many attempts. Try again in 15 minutes." });
    current.count += 1;
    attempts.set(req.ip, current);
    const user = username.trim();
    const account = accounts.get(user);
    if (!(await bcrypt.compare(password, account?.hash || dummyHash)) || !account) {
      return res.status(401).json({ message: "Incorrect username or password." });
    }
    if (attempts.get(req.ip) === current) current.count -= 1;
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.user = user;
      req.session.save((saveError) => saveError ? next(saveError) : res.json({ user, role: account.role }));
    });
  });
  app.post("/api/auth/logout", (req, res, next) => {
    if (!allowedOrigins.has(req.get("origin"))) return res.sendStatus(403);
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie(name, cookie).sendStatus(204);
    });
  });

  app.use("/api", (req, res, next) => {
    const path = req.originalUrl.split("?")[0];
    const role = roleFor(req);
    const reading = ["GET", "HEAD"].includes(req.method);
    const correcting = req.method === "PATCH" && correctionPath.test(path);
    if (role === "operator" &&
        !(reading ? operatorReads.has(path) : correcting || (req.method === "POST" && path === "/api/station0/register"))) {
      return res.status(403).json({ message: "This account can only use Registration and PK Storage." });
    }
    // Reader endpoints still enforce their own device token.
    if (!testing && req.method === "POST" && machinePosts.has(path)) return next();
    if (!role) return res.status(401).json({ message: "Sign in to continue." });
    if (!reading && !allowedOrigins.has(req.get("origin"))) {
      return res.sendStatus(403);
    }
    if (correcting || path === "/api/station0/registrations" || path === "/api/station0/register" ||
        path === "/api/station1/inventory") {
      req.headers["x-station0-token"] = process.env.STATION0_API_TOKEN || "";
    }
    if (path === "/api/station0/reader/latest") {
      req.headers["x-reader-token"] = process.env.STATION0_READER_TOKEN || "";
    }
    next();
  });

  app.get("/api/auth/accounts", (req, res) => {
    if (!isAccountAdmin(req)) return res.sendStatus(403);
    res.json({ accounts: [...accounts].map(([username, account]) => ({ username, role: account.role })) });
  });

  app.post("/api/auth/accounts", async (req, res) => {
    if (!isAccountAdmin(req) || (!testing && !req.secure)) return res.sendStatus(403);
    if (!req.is("application/json")) return res.sendStatus(415);
    const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
    const { password, role } = req.body || {};
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(username) || !["operator", "full"].includes(role)) {
      return res.status(400).json({ message: "Choose a role and use letters, numbers, dots, underscores or hyphens in the username." });
    }
    if (typeof password !== "string" || password.length < 12 || Buffer.byteLength(password) > 72) {
      return res.status(400).json({ message: "Use a password with at least 12 characters and at most 72 UTF-8 bytes." });
    }
    const exists = () => [...accounts.keys()].some((user) => user.toLowerCase() === username.toLowerCase());
    if (exists()) return res.status(409).json({ message: "That username is already in use." });
    const account = { hash: await bcrypt.hash(password, 12), role };
    if (exists()) return res.status(409).json({ message: "That username is already in use." });

    const updated = new Map(managedAccounts).set(username, account);
    const temporaryFile = `${accountsFile}.${randomBytes(8).toString("hex")}.tmp`;
    try {
      writeFileSync(temporaryFile, JSON.stringify(Object.fromEntries(updated), null, 2) + "\n", {
        mode: 0o600, flag: "wx",
      });
      renameSync(temporaryFile, accountsFile);
    } catch (error) {
      if (existsSync(temporaryFile)) {
        try { unlinkSync(temporaryFile); } catch (cleanupError) { console.error("[ACCOUNTS CLEANUP]", cleanupError.code); }
      }
      console.error("[ACCOUNTS SAVE]", error.code);
      return res.status(500).json({ message: "Could not save the account. Check that the backend can write to its account file." });
    }
    managedAccounts.set(username, account);
    accounts.set(username, account);
    res.status(201).json({ username, role });
  });
}

module.exports = { installAuth };
