import "dotenv/config";
import express from "express";
import helmet from "helmet";
import session from "express-session";
import SQLiteStoreFactory from "connect-sqlite3";
import Database from "better-sqlite3";
import rateLimit from "express-rate-limit";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const SQLiteStore = SQLiteStoreFactory(session);
const dataDir = path.join(__dirname, "data");
const fs = await import("node:fs");
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, "omnia.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS articles (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 title TEXT NOT NULL, category TEXT NOT NULL, excerpt TEXT NOT NULL,
 body TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL, email TEXT NOT NULL, message TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);`);

const count = db.prepare("SELECT COUNT(*) AS n FROM articles").get().n;
if (!count) {
  const seed = db.prepare("INSERT INTO articles (title,category,excerpt,body) VALUES (?,?,?,?)");
  [
    ["How to think critically", "Thinking", "A practical introduction to questioning claims and evaluating evidence.", "Critical thinking means examining claims instead of accepting them automatically. Ask: What is the evidence? Is the source reliable? What assumptions are being made? What alternative explanations exist? Separate facts from opinions, check more than one credible source, and be willing to update your view when better evidence appears."],
    ["Understanding artificial intelligence", "Technology", "What AI is, how it works, and where its limits matter.", "Artificial intelligence is a broad field focused on computer systems performing tasks that often require human-like capabilities, such as recognising patterns, understanding language, and making predictions. Many modern systems learn statistical patterns from data. They can be useful, but may make mistakes, reflect biases, or present uncertain information confidently. Verify important claims."],
    ["The basics of personal finance", "Finance", "Learn the foundations of budgeting, saving, risk, and investing.", "Personal finance starts with understanding income, expenses, and goals. A budget helps you see where money goes. An emergency fund can help with unexpected costs. Investing involves risk: values can rise or fall, and returns are never guaranteed. Learn about fees, diversification, time horizons, and the risks of products before committing money."],
    ["How scientific evidence develops", "Science", "Explore hypotheses, experiments, peer review, and changing knowledge.", "Science is a process for building and testing explanations about the natural world. Researchers form questions, propose hypotheses, gather evidence, analyse results, and share methods for scrutiny. A single study rarely settles a question. Confidence grows when independent research produces consistent results and weaknesses are openly examined."]
  ].forEach(a => seed.run(...a));
}

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
  fontSrc: ["'self'", "https://fonts.gstatic.com"], scriptSrc: ["'self'"],
  imgSrc: ["'self'", "data:"], connectSrc: ["'self'"]
}}}));
app.use(express.json({ limit: "30kb" }));
app.use(express.urlencoded({ extended: false, limit: "30kb" }));
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: dataDir }),
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));

const chatLimiter = rateLimit({ windowMs: 60_000, limit: 15, standardHeaders: "draft-7", legacyHeaders: false });
const formLimiter = rateLimit({ windowMs: 60_000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false });
const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false });

const clean = (v, max=4000) => String(v ?? "").trim().slice(0, max);
const requireAdmin = (req,res,next) => req.session?.admin ? next() : res.status(401).json({ error: "Please sign in as an administrator." });

app.get("/api/health", (req,res) => res.json({ ok:true, aiConfigured: Boolean(process.env.OPENAI_API_KEY) }));

app.get("/api/articles", (req,res) => {
  const q = clean(req.query.q, 120);
  const category = clean(req.query.category, 60);
  let sql = "SELECT id,title,category,excerpt,body,created_at FROM articles WHERE published=1";
  const args = [];
  if (q) { sql += " AND (title LIKE ? OR excerpt LIKE ? OR body LIKE ?)"; args.push(`%${q}%`,`%${q}%`,`%${q}%`); }
  if (category && category !== "All") { sql += " AND category=?"; args.push(category); }
  sql += " ORDER BY created_at DESC, id DESC";
  res.json(db.prepare(sql).all(...args));
});

app.post("/api/contact", formLimiter, (req,res) => {
  const name = clean(req.body.name, 80), email = clean(req.body.email, 160), message = clean(req.body.message, 2000);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 5) return res.status(400).json({error:"Enter a name, valid email, and message of at least 5 characters."});
  db.prepare("INSERT INTO messages(name,email,message) VALUES(?,?,?)").run(name,email,message);
  res.json({ok:true});
});

app.post("/api/chat", chatLimiter, async (req,res) => {
  const question = clean(req.body.message, 2000);
  const mode = req.body.mode === "tutor" ? "tutor" : "general";
  if (!question) return res.status(400).json({error:"Write a question first."});
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({error:"The AI assistant is not configured yet. The site owner must add OPENAI_API_KEY in the hosting Secrets settings."});
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method:"POST",
      headers: { "Content-Type":"application/json", "Authorization":`Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        messages: [
          {role:"system", content: mode === "tutor"
            ? "You are OMNIA Tutor, a patient educational assistant. Explain concepts clearly, use examples, encourage learning, and acknowledge uncertainty. Do not simply do assessed work; teach the method."
            : "You are OMNIA, a helpful educational assistant. Give clear, balanced, accurate explanations. Distinguish established facts from uncertainty and encourage checking important claims."},
          {role:"user", content:question}
        ],
        temperature:0.5
      })
    });
    const data = await response.json();
    if (!response.ok) return res.status(502).json({error:data?.error?.message || "The AI service could not complete the request."});
    res.json({reply:data.choices?.[0]?.message?.content || "I couldn't generate a response. Please try again."});
  } catch (err) {
    console.error("AI request failed:", err.message);
    res.status(502).json({error:"The AI service is temporarily unavailable. Please try again."});
  }
});

app.post("/api/admin/login", loginLimiter, (req,res) => {
  const email = clean(req.body.email,160), password = String(req.body.password || "");
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) return res.status(503).json({error:"Admin credentials have not been configured in hosting Secrets."});
  const a = Buffer.from(email), b = Buffer.from(process.env.ADMIN_EMAIL);
  const c = Buffer.from(password), d = Buffer.from(process.env.ADMIN_PASSWORD);
  const emailOk = a.length === b.length && crypto.timingSafeEqual(a,b);
  const passOk = c.length === d.length && crypto.timingSafeEqual(c,d);
  if (!emailOk || !passOk) return res.status(401).json({error:"Email or password is incorrect."});
  req.session.admin = true;
  res.json({ok:true});
});
app.post("/api/admin/logout", requireAdmin, (req,res) => req.session.destroy(() => res.json({ok:true})));
app.get("/api/admin/stats", requireAdmin, (req,res) => res.json({
  articles: db.prepare("SELECT COUNT(*) n FROM articles").get().n,
  messages: db.prepare("SELECT COUNT(*) n FROM messages").get().n
}));
app.get("/api/admin/articles", requireAdmin, (req,res) => res.json(db.prepare("SELECT * FROM articles ORDER BY id DESC").all()));
app.post("/api/admin/articles", requireAdmin, (req,res) => {
  const title=clean(req.body.title,140), category=clean(req.body.category,60), excerpt=clean(req.body.excerpt,300), body=clean(req.body.body,8000);
  if (!title || !category || !excerpt || !body) return res.status(400).json({error:"Complete every article field."});
  const result=db.prepare("INSERT INTO articles(title,category,excerpt,body,published) VALUES(?,?,?,?,1)").run(title,category,excerpt,body);
  res.json({ok:true,id:result.lastInsertRowid});
});
app.patch("/api/admin/articles/:id", requireAdmin, (req,res) => {
  const result=db.prepare("UPDATE articles SET published=CASE published WHEN 1 THEN 0 ELSE 1 END WHERE id=?").run(Number(req.params.id));
  res.json({ok:result.changes===1});
});
app.delete("/api/admin/articles/:id", requireAdmin, (req,res) => {
  db.prepare("DELETE FROM articles WHERE id=?").run(Number(req.params.id)); res.json({ok:true});
});
app.get("/api/admin/messages", requireAdmin, (req,res) => res.json(db.prepare("SELECT * FROM messages ORDER BY id DESC").all()));

app.get("*", (req,res) => res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT, () => console.log(`OMNIA running on port ${PORT}`));
