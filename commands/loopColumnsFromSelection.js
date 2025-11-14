const vscode = require("vscode");
const { Client } = require("pg");
const mysql = require("mysql2/promise");
const { MongoClient } = require("mongodb");

function splitWords(s) {
  const x = String(s || "");
  const a = x.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^a-zA-Z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  return a.length ? a : [x];
}

function toLower(s) { return splitWords(s).join("").toLowerCase(); }
function toUpper(s) { return splitWords(s).join("").toUpperCase(); }
function toSnake(s) { return splitWords(s).map(w => w.toLowerCase()).join("_"); }
function toKebab(s) { return splitWords(s).map(w => w.toLowerCase()).join("-"); }
function toPascal(s) { return splitWords(s).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(""); }
function toCamel(s) { const p = toPascal(s); return p ? p.charAt(0).toLowerCase() + p.slice(1) : p; }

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

function dbKind(url) {
  try {
    const u = new URL(url);
    if (u.protocol.startsWith("postgres")) return "postgres";
    if (u.protocol.startsWith("mysql")) return "mysql";
    if (u.protocol.startsWith("mongodb")) return "mongodb";
  } catch {}
  return "unknown";
}

async function pickTable(dbUrl) {
  const kind = dbKind(dbUrl);
  if (kind === "postgres") {
    const client = new Client({ connectionString: dbUrl });
    try {
      await client.connect();
      const q = `select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema') order by n.nspname, c.relname`;
      const r = await client.query(q);
      const items = r.rows.map(x => ({ label: `${x.schema}.${x.name}`, table: x.name, schema: x.schema }));
      const pick = await vscode.window.showQuickPick(items, { placeHolder: "Select table" });
      if (!pick) return null;
      return { kind, schema: pick.schema, table: pick.table };
    } finally { try { await client.end(); } catch {} }
  } else if (kind === "mysql") {
    const conn = await mysql.createConnection(dbUrl);
    try {
      let dbName = "";
      try { const u = new URL(dbUrl); dbName = (u.pathname || "").replace(/^\//, ""); } catch {}
      if (!dbName) {
        dbName = await vscode.window.showInputBox({ prompt: "Enter MySQL database name", ignoreFocusOut: true, validateInput: v => (v && v.trim() ? null : "Required") });
        if (!dbName) return null;
      }
      const [rows] = await conn.execute(`select table_name as name from information_schema.tables where table_type='BASE TABLE' and table_schema = ? order by table_name`, [dbName]);
      const items = rows.map(x => ({ label: String(x.name || x.TABLE_NAME) }));
      const pick = await vscode.window.showQuickPick(items, { placeHolder: "Select table" });
      if (!pick) return null;
      return { kind, schema: dbName, table: pick.label };
    } finally { try { await conn.end(); } catch {} }
  } else if (kind === "mongodb") {
    let dbName = "";
    try { const u = new URL(dbUrl); dbName = (u.pathname || "").replace(/^\//, ""); } catch {}
    if (!dbName) {
      dbName = await vscode.window.showInputBox({ prompt: "Enter MongoDB database name", ignoreFocusOut: true, validateInput: v => (v && v.trim() ? null : "Required") });
      if (!dbName) return null;
    }
    const client = new MongoClient(dbUrl);
    try {
      await client.connect();
      const db = client.db(dbName);
      const cols = await db.listCollections({}, { nameOnly: true }).toArray();
      const items = cols.map(c => ({ label: c.name }));
      const pick = await vscode.window.showQuickPick(items, { placeHolder: "Select collection" });
      if (!pick) { await client.close(); return null; }
      await client.close();
      return { kind, schema: dbName, table: pick.label }; 
    } catch (e) { try { await client.close(); } catch {} throw e; }
  }
  return null;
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
      let dbName = "";
      try { const u = new URL(dbUrl); dbName = (u.pathname || "").replace(/^\//, ""); } catch {}
      if (!dbName) {
        dbName = await vscode.window.showInputBox({ prompt: "Enter MySQL database name", ignoreFocusOut: true, validateInput: v => (v && v.trim() ? null : "Required") });
        if (!dbName) return null;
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
      order by ordinal_position`, [info.schema, info.table]);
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

module.exports = function (context) {
  return vscode.commands.registerCommand("ai-database.loopColumnsFromSelection", async function () {
    const editor = vscode.window.activeTextEditor;
    if (!editor) { vscode.window.showErrorMessage("No active editor"); return; }
    const sel = editor.selection;
    const tpl = editor.document.getText(sel);
    if (!tpl || !tpl.trim()) { vscode.window.showErrorMessage("No selected template text"); return; }
    const dbUrl = await context.secrets.get("ai-database.dbUrl");
    if (!dbUrl) {
      const action = await vscode.window.showErrorMessage("Database URL not set.", "Set Database URL");
      if (action === "Set Database URL") await vscode.commands.executeCommand("ai-database.setDatabaseUrl");
      return;
    }
    const picked = await pickTable(dbUrl);
    if (!picked) return;
    const cols = await listColumns(dbUrl, picked);
    if (!cols.length) { vscode.window.showWarningMessage("No columns found"); return; }
    const primary = await vscode.window.showInputBox({ prompt: "Primary keyword to replace (optional)", ignoreFocusOut: true });
    const tbForms = buildForms(picked.table);
    const joinInput = await vscode.window.showInputBox({ prompt: "Join text between rows", value: "\\n", ignoreFocusOut: true });
    if (joinInput == null) return;
    const joiner = unescapeJoin(joinInput);
    const out = cols.map(c => {
      const baseTpl = (primary && primary.trim())
        ? tpl.replace(new RegExp(primary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (mm) => convertByStyle(c.name || c, detectCaseStyle(mm)))
        : tpl;
      const meta = {
        type: String(c.type || "").toLowerCase(),
        typeHtml: dbTypeToHtml(picked.kind, c.type),
        length: toLengthString(c)
      };
      return renderTemplate(baseTpl, tbForms, buildForms(c.name || c), meta);
    }).join(joiner);
    await editor.edit(editBuilder => { editBuilder.replace(sel, out); });
  });
};
