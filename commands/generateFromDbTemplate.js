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
      return r.rows.map(x => ({ label: `${x.schema}.${x.name}`, table: x.name, schema: x.schema }));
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
      return rows.map(x => ({ label: String(x.name || x.TABLE_NAME), table: String(x.name || x.TABLE_NAME), schema: dbName }));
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
      return cols.map(c => ({ label: `${c.name}`, table: c.name, schema: dbName }));
    } finally {
      try { await client.close(); } catch {}
    }
  }
  return [];
}

async function listColumns(dbUrl, info) {
  if (!info) return [];
  if (info.kind === "postgres") {
    const client = new Client({ connectionString: dbUrl });
    try {
      await client.connect();
      const q = `select c.ordinal_position, c.column_name, c.data_type, c.is_nullable, c.column_default, c.character_maximum_length, c.numeric_precision, c.numeric_scale from information_schema.columns c where c.table_schema = $1 and c.table_name = $2 order by c.ordinal_position`;
      const r = await client.query(q, [info.schema, info.table]);
      return r.rows.map(x => ({
        name: String(x.column_name),
        type: String(x.data_type || "").toLowerCase(),
        char_len: x.character_maximum_length == null ? null : Number(x.character_maximum_length),
        num_precision: x.numeric_precision == null ? null : Number(x.numeric_precision),
        num_scale: x.numeric_scale == null ? null : Number(x.numeric_scale),
        is_nullable: String(x.is_nullable || "").toUpperCase() !== "NO" ? true : false
      }));
    } finally { try { await client.end(); } catch {} }
  } else if (info.kind === "mysql") {
    const conn = await mysql.createConnection(dbUrl);
    try {
      let dbName = info.schema || "";
      if (!dbName) {
        try { const u = new URL(dbUrl); dbName = (u.pathname || "").replace(/^\//, ""); } catch {}
      }
      if (!dbName) {
        dbName = await vscode.window.showInputBox({ prompt: "Enter MySQL database name", ignoreFocusOut: true, validateInput: v => (v && v.trim() ? null : "Required") });
        if (!dbName) return [];
      }
      const [rows] = await conn.execute(`select 
        ordinal_position as ordinal_position,
        column_name as column_name,
        data_type as data_type,
        is_nullable as is_nullable,
        column_default as column_default,
        character_maximum_length as character_maximum_length,
        numeric_precision as numeric_precision,
        numeric_scale as numeric_scale
      from information_schema.columns 
      where table_schema = ? and table_name = ? 
      order by ordinal_position`, [dbName, info.table]);
      return rows.map(x => ({
        name: String(x.column_name || x.COLUMN_NAME),
        type: String(x.data_type || x.DATA_TYPE || "").toLowerCase(),
        char_len: x.character_maximum_length == null ? null : Number(x.character_maximum_length || x.CHARACTER_MAXIMUM_LENGTH),
        num_precision: x.numeric_precision == null ? null : Number(x.numeric_precision || x.NUMERIC_PRECISION),
        num_scale: x.numeric_scale == null ? null : Number(x.numeric_scale || x.NUMERIC_SCALE),
        is_nullable: String((x.is_nullable || x.IS_NULLABLE || "")).toUpperCase() !== "NO" ? true : false
      }));
    } finally { try { await conn.end(); } catch {} }
  } else if (info.kind === "mongodb") {
    const client = new MongoClient(dbUrl);
    try {
      await client.connect();
      const db = client.db(info.schema);
      const sample = await db.collection(info.table).find({}).limit(100).toArray();
      const m = new Map();
      for (const d of sample) {
        for (const k of Object.keys(d)) {
          const v = d[k];
          let t;
          if (v === null) t = "null"; else if (Array.isArray(v)) t = "array"; else if (v instanceof Date) t = "date"; else t = typeof v;
          if (!m.has(k)) m.set(k, new Set());
          m.get(k).add(t);
        }
      }
      return Array.from(m.entries()).map(([name, set]) => ({ name, type: set.size === 1 ? Array.from(set)[0] : "mixed", char_len: null, num_precision: null, num_scale: null, is_nullable: true }));
    } finally { try { await client.close(); } catch {} }
  }
  return [];
}

function dbTypeToHtml(kind, t) {
  const x = String(t || "").toLowerCase();
  if (kind === "mysql") {
    if (/(int|bigint|smallint|mediumint|tinyint)\b/.test(x)) return "number";
    if (/(decimal|numeric|double|float)\b/.test(x)) return "number";
    if (/(date)\b/.test(x)) return "date";
    if (/(datetime|timestamp)\b/.test(x)) return "datetime-local";
    if (/(time)\b/.test(x)) return "time";
    if (/(char|varchar|text|tinytext|mediumtext|longtext)\b/.test(x)) return "text";
    if (/bool|boolean/.test(x)) return "checkbox";
    return "text";
  } else if (kind === "postgres") {
    if (/(integer|int|bigint|smallint|real|double precision|numeric)\b/.test(x)) return "number";
    if (/(date)\b/.test(x)) return "date";
    if (/(timestamp)\b/.test(x)) return "datetime-local";
    if (/(time)\b/.test(x)) return "time";
    if (/(boolean)\b/.test(x)) return "checkbox";
    if (/(char|varchar|character varying|text)\b/.test(x)) return "text";
    return "text";
  } else if (kind === "mongodb") {
    if (x === "number") return "number";
    if (x === "boolean") return "checkbox";
    if (x === "date") return "date";
    return "text";
  }
  return "text";
}

function toLengthString(c) {
  if (c == null) return "";
  if (c.char_len != null) return String(c.char_len);
  if (c.num_precision != null && c.num_scale != null) return `${c.num_precision},${c.num_scale}`;
  if (c.num_precision != null) return String(c.num_precision);
  return "";
}

function buildForms(name) {
  return {
    name: String(name),
    name_title: toPascal(name),
    name_lower: toLower(name),
    name_upper: toUpper(name),
    name_camel: toCamel(name),
    name_snake: toSnake(name),
    name_kebab: toKebab(name)
  };
}

function unescapeJoin(s) {
  const x = String(s ?? "");
  return x.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\r/g, "\r");
}

function renderTemplate(tpl, tbForms, colForms, meta) {
  let s = String(tpl || "");
  s = s.replace(/\{\{\s*tb\.name(?:_(title|lower|upper|camel|snake|kebab))?\s*\}\}/gi, (_, g1) => (g1 ? tbForms[`name_${g1}`] : tbForms.name));
  s = s.replace(/\{\{\s*name(?:_(title|lower|upper|camel|snake|kebab))?\s*\}\}/gi, (_, g1) => (g1 ? colForms[`name_${g1}`] : colForms.name));
  s = s.replace(/\{\{\s*type(?:\.(html))?\s*\}\}/gi, (_, g1) => (g1 ? meta.typeHtml : meta.type));
  s = s.replace(/\{\{\s*length\s*\}\}/gi, () => meta.length);
  return s;
}

function expandColumnBlocks(tpl, tbForms, cols, kind) {
  const re = /\{\{\s*col\$start\$(.*?)\}\}([\s\S]*?)\{\{\s*col\$end\s*\}\}/gi;
  return String(tpl || "").replace(re, (_, joinRaw, innerTpl) => {
    const raw = String(joinRaw || "");
    const spaceIdx = raw.indexOf(" ");
    const joinPart = spaceIdx >= 0 ? raw.slice(0, spaceIdx).trim() : raw;
    const skipPart = spaceIdx >= 0 ? raw.slice(spaceIdx + 1) : "";
    const joiner = unescapeJoin(joinPart || "");
    const skipSet = new Set();
    if (skipPart && skipPart.trim()) {
      skipPart.split(",").forEach(x => {
        const name = String(x || "").trim().replace(/^\$/, "");
        if (name) skipSet.add(name.toLowerCase());
      });
    }
    const pieces = cols.filter(c => !skipSet.has(String((c && c.name) || c || "").toLowerCase())).map(c => {
      const meta = {
        type: String(c.type || "").toLowerCase(),
        typeHtml: dbTypeToHtml(kind, c.type),
        length: toLengthString(c)
      };
      return renderTemplate(innerTpl, tbForms, buildForms(c.name || c), meta);
    });
    return pieces.join(joiner);
  });
}

function replacePrimaryOutsideColumnBlocks(tpl, primary, tableName) {
  const src = String(tpl || "");
  const kw = String(primary || "");
  if (!kw.trim()) return src;
  const blockRe = /\{\{\s*col\$start\$(.*?)\}\}([\s\S]*?)\{\{\s*col\$end\s*\}\}/gi;
  const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const primRe = new RegExp(esc, "gi");
  let out = "";
  let lastIndex = 0;
  let m;
  while ((m = blockRe.exec(src)) != null) {
    const before = src.slice(lastIndex, m.index);
    const beforeReplaced = before.replace(primRe, mm => convertByStyle(tableName, detectCaseStyle(mm)));
    out += beforeReplaced;
    out += m[0];
    lastIndex = blockRe.lastIndex;
  }
  if (lastIndex === 0) {
    return src.replace(primRe, mm => convertByStyle(tableName, detectCaseStyle(mm)));
  }
  const tail = src.slice(lastIndex).replace(primRe, mm => convertByStyle(tableName, detectCaseStyle(mm)));
  return out + tail;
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
    const kind = dbKind(dbUrl);
    for (const it of picked) {
      const tableName = it.table || it.label;
      const baseReplaced = replacePrimaryOutsideColumnBlocks(original, primary, tableName);
      const tbInfo = { kind, schema: it.schema || '', table: tableName };
      const cols = await listColumns(dbUrl, tbInfo);
      const tbForms = buildForms(tableName);
      const replaced = cols && cols.length ? expandColumnBlocks(baseReplaced, tbForms, cols, kind) : baseReplaced;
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
