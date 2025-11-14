const vscode = require("vscode");
const { Client } = require("pg");
const mysql = require("mysql2/promise");
const { MongoClient } = require("mongodb");
const path = require("path");

function dbKind(url) {
  try {
    const u = new URL(url);
    if (u.protocol.startsWith("postgres")) return "postgres";
    if (u.protocol.startsWith("mysql")) return "mysql";
    if (u.protocol.startsWith("mongodb")) return "mongodb";
  } catch {}
  return "unknown";
}

function splitWords(s) {
  const x = String(s || "");
  const a = x
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return a.length ? a : [x];
}

function toLower(s) { return splitWords(s).join("").toLowerCase(); }
function toUpper(s) { return splitWords(s).join("").toUpperCase(); }
function toSnake(s) { return splitWords(s).map(w => w.toLowerCase()).join("_"); }
function toKebab(s) { return splitWords(s).map(w => w.toLowerCase()).join("-"); }
function toPascal(s) { return splitWords(s).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(""); }
function toCamel(s) {
  const p = toPascal(s);
  return p ? p.charAt(0).toLowerCase() + p.slice(1) : p;
}

function detectCaseStyle(sample) {
  const txt = String(sample || "");
  if (txt.includes("_")) return "snake";
  if (txt.includes("-")) return "kebab";
  if (txt.toUpperCase() === txt) return "upper";
  if (txt.toLowerCase() === txt) return "lower";
  if (/^[A-Z][A-Za-z0-9]*$/.test(txt)) return "pascal";
  return "camel";
}

function convertByStyle(name, style) {
  if (style === "snake") return toSnake(name);
  if (style === "kebab") return toKebab(name);
  if (style === "upper") return toUpper(name);
  if (style === "lower") return toLower(name);
  if (style === "pascal") return toPascal(name);
  return toCamel(name);
}

function historyBaseDir(fallbackDir) {
  if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length) {
    return vscode.workspace.workspaceFolders[0].uri.fsPath;
  }
  return fallbackDir;
}

async function saveHistory(dirPath, contextInfo, items) {
  if (!items || !items.length) return;
  const baseDir = historyBaseDir(dirPath || "");
  if (!baseDir) return;
  const fileUri = vscode.Uri.file(path.join(baseDir, ".ai-database-template.json"));
  let json = { version: 1, history: [] };
  try {
    const data = await vscode.workspace.fs.readFile(fileUri);
    const txt = Buffer.from(data).toString("utf8");
    const parsed = JSON.parse(txt);
    if (parsed && Array.isArray(parsed.history)) json = parsed;
  } catch {}
  json.history.push({
    ...contextInfo,
    items,
  });
  const out = JSON.stringify(json, null, 2);
  await vscode.workspace.fs.writeFile(fileUri, Buffer.from(out, "utf8"));
}

async function listTables(context, dbUrl) {
  const kind = dbKind(dbUrl);
  if (kind === "postgres") {
    const client = new Client({ connectionString: dbUrl });
    try {
      await client.connect();
      const q = `select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema') order by n.nspname, c.relname`;
      const r = await client.query(q);
      return r.rows.map(x => ({ label: `${x.schema}.${x.name}`, table: x.name }));
    } finally {
      try { await client.end(); } catch {}
    }
  } else if (kind === "mysql") {
    const conn = await mysql.createConnection(dbUrl);
    try {
      let dbName = "";
      try { const u = new URL(dbUrl); dbName = (u.pathname || "").replace(/^\//, ""); } catch {}
      if (!dbName) {
        dbName = await vscode.window.showInputBox({ prompt: "Enter MySQL database name", ignoreFocusOut: true, validateInput: v => (v && v.trim() ? null : "Required") });
        if (!dbName) return [];
      }
      const [rows] = await conn.execute(`select table_name as name from information_schema.tables where table_type='BASE TABLE' and table_schema = ? order by table_name`, [dbName]);
      return rows.map(x => ({ label: String(x.name || x.TABLE_NAME), table: String(x.name || x.TABLE_NAME) }));
    } finally {
      try { await conn.end(); } catch {}
    }
  } else if (kind === "mongodb") {
    let dbName = "";
    try { const u = new URL(dbUrl); dbName = (u.pathname || "").replace(/^\//, ""); } catch {}
    if (!dbName) {
      dbName = await vscode.window.showInputBox({ prompt: "Enter MongoDB database name", ignoreFocusOut: true, validateInput: v => (v && v.trim() ? null : "Required") });
      if (!dbName) return [];
    }
    const client = new MongoClient(dbUrl);
    try {
      await client.connect();
      const db = client.db(dbName);
      const cols = await db.listCollections({}, { nameOnly: true }).toArray();
      return cols.map(c => ({ label: `${c.name}`, table: c.name }));
    } finally {
      try { await client.close(); } catch {}
    }
  }
  return [];
}

async function ensureTemplateWithPlaceholder(raw, keyword) {
  const kw = String(keyword || "");
  if (!raw || !raw.trim()) return `{{name}}.txt`;
  if (/\{\{\s*name(?:_[a-z]+)?\s*\}\}/i.test(raw)) return raw;
  const re = new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  let had = false;
  const replaced = raw.replace(re, () => { had = true; return "{{name}}"; });
  if (had) return replaced;
  return `{{name}}-${raw}`;
}

async function pickManyTables(items) {
  const qp = vscode.window.createQuickPick();
  qp.title = "Select tables";
  qp.canSelectMany = true;
  qp.items = items;
  qp.selectedItems = items;
  qp.ignoreFocusOut = true;
  const picked = await new Promise(resolve => {
    qp.onDidAccept(() => { resolve(qp.selectedItems); qp.hide(); });
    qp.onDidHide(() => resolve(undefined));
    qp.show();
  });
  return Array.isArray(picked) ? picked : [];
}

module.exports = function (context) {
  return vscode.commands.registerCommand("ai-database.generateFromDbTemplate", async function () {
    const editor = vscode.window.activeTextEditor;
    if (!editor) { vscode.window.showErrorMessage("No active editor"); return; }
    const doc = editor.document;
    const sel = doc.getText(editor.selection).trim();
    const primary = await vscode.window.showInputBox({ prompt: "Primary keyword", value: sel || undefined, ignoreFocusOut: true, validateInput: v => (v && v.trim() ? null : "Required") });
    if (!primary) return;
    const dbUrl = await context.secrets.get("ai-database.dbUrl");
    if (!dbUrl) {
      const action = await vscode.window.showErrorMessage("Database URL not set.", "Set Database URL");
      if (action === "Set Database URL") await vscode.commands.executeCommand("ai-database.setDatabaseUrl");
      return;
    }
    const items = await listTables(context, dbUrl);
    if (!items.length) { vscode.window.showWarningMessage("No tables found"); return; }
    const picked = await pickManyTables(items);
    if (!picked.length) return;
    const original = doc.getText();
    const baseName = doc.uri.scheme === 'file' ? path.basename(doc.uri.fsPath) : `template.txt`;
    const suggested = await ensureTemplateWithPlaceholder(baseName, primary);
    const templateInput = await vscode.window.showInputBox({ prompt: "Template filename (use primary keyword, will be {{name}})", value: suggested, ignoreFocusOut: true, validateInput: v => (v && v.trim() ? null : "Required") });
    if (!templateInput) return;
    const templ = await ensureTemplateWithPlaceholder(templateInput, primary);
    let fileStyle = "snake";
    const m = new RegExp(primary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").exec(templateInput);
    if (m && m[0]) fileStyle = detectCaseStyle(m[0]);
    let dirPath = '';
    if (doc.uri.scheme === 'file') dirPath = path.dirname(doc.uri.fsPath);
    else if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length) dirPath = vscode.workspace.workspaceFolders[0].uri.fsPath;
    else { vscode.window.showErrorMessage("No folder to write file"); return; }
    let lastOut = null;
    const historyItems = [];
    const historyContext = {
      primary,
      template: templ,
      fileStyle,
      dirPath,
      templateFile: doc.uri.scheme === 'file' ? doc.uri.fsPath : null,
      createdAt: new Date().toISOString(),
    };
    for (const it of picked) {
      const tableName = it.table || it.label;
      const re = new RegExp(primary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      const replaced = original.replace(re, (mm) => convertByStyle(tableName, detectCaseStyle(mm)));
      const nm = convertByStyle(tableName, fileStyle);
      const forms = {
        name: nm,
        name_title: toPascal(tableName),
        name_lower: toLower(tableName),
        name_upper: toUpper(tableName),
        name_camel: toCamel(tableName),
      };
      let outName = templ.replace(/\{\{\s*name(?:_(title|lower|upper|camel))?\s*\}\}/g, (__, g1) => (g1 ? forms[`name_${g1}`] : forms.name));
      const parsed = path.parse(outName);
      if (parsed.name === `${nm}-${nm}`) outName = `${nm}${parsed.ext}`;
      else {
        const mdup = /(.*)[-_]([^-_]+)$/.exec(parsed.name);
        if (mdup) {
          const left = mdup[1];
          const right = mdup[2];
          const norm = (s) => String(s || "").replace(/[^a-zA-Z0-9]+/g, "").toLowerCase();
          if (norm(left) === norm(right)) outName = `${right}${parsed.ext}`;
        }
      }
      const outUri = vscode.Uri.file(path.join(dirPath, outName));
      const stat = await vscode.workspace.fs.stat(outUri).then(s => s).catch(() => null);
      if (stat) {
        const action = await vscode.window.showWarningMessage(`File exists: ${outName}`, "Overwrite", "Skip");
        if (action !== "Overwrite") continue;
      }
      await vscode.workspace.fs.writeFile(outUri, Buffer.from(replaced, "utf8"));
      lastOut = outUri;
      historyItems.push({
        tableName,
        outName,
        outPath: outUri.fsPath,
      });
    }
    if (lastOut) {
      try {
        await saveHistory(dirPath, historyContext, historyItems);
      } catch {}
      await vscode.window.showTextDocument(lastOut, { preview: false });
      vscode.window.showInformationMessage(`Generated ${picked.length} file(s)`);
    }
  });
};
