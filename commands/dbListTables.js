const vscode = require("vscode");
const { Client } = require("pg");
const mysql = require("mysql2/promise");
const { MongoClient } = require("mongodb");

function humanBytes(b) {
  if (!b || b < 1024) return `${b || 0} B`;
  const u = ["KB", "MB", "GB", "TB"]; let i = -1; let v = b;
  do { v = v / 1024; i++; } while (v >= 1024 && i < u.length - 1);
  return `${v.toFixed(1)} ${u[i]}`;
}

function typeSuffix(x) {
  if (x.character_maximum_length != null) return `(${x.character_maximum_length})`;
  if (x.numeric_precision != null) return `(${x.numeric_precision}${x.numeric_scale != null ? "," + x.numeric_scale : ""})`;
  return "";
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

function collectMongoFieldTypes(docs) {
  const m = new Map();
  for (const d of docs || []) {
    for (const k of Object.keys(d)) {
      const v = d[k];
      let t;
      if (v === null) t = "null"; else if (Array.isArray(v)) t = "array"; else if (v instanceof Date) t = "date"; else t = typeof v;
      if (!m.has(k)) m.set(k, new Set());
      m.get(k).add(t);
    }
  }
  return Array.from(m.entries()).map(([k, set]) => ({ field: k, types: Array.from(set).sort().join("|") }));
}

module.exports = function (context) {
  return vscode.commands.registerCommand("ai-database.dbListTables", async function () {
    const dbUrl = await context.secrets.get("ai-database.dbUrl");
    if (!dbUrl) {
      vscode.window.showWarningMessage("Database URL not set. Run 'DB Set Database URL'.");
      return;
    }
    const output = vscode.window.createOutputChannel("AI Database");
    try {
      const kind = dbKind(dbUrl);
      output.show(true);
      if (kind === "postgres") {
        const client = new Client({ connectionString: dbUrl });
        try {
          await client.connect();
          const q = `select n.nspname as schema, c.relname as name, pg_total_relation_size(c.oid) as total_bytes, coalesce(s.n_live_tup,0) as rows_estimate from pg_class c join pg_namespace n on n.oid=c.relnamespace left join pg_stat_user_tables s on s.relid=c.oid where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema') order by n.nspname, c.relname`;
          const r = await client.query(q);
          output.appendLine("Tables");
          r.rows.forEach((x) => {
            output.appendLine(`${x.schema}.${x.name}  rows≈${x.rows_estimate}  size=${humanBytes(Number(x.total_bytes))}`);
          });
          const items = r.rows.map((x) => ({ label: `${x.schema}.${x.name}`, description: `rows≈${x.rows_estimate}  size=${humanBytes(Number(x.total_bytes))}` }));
          const pick = await vscode.window.showQuickPick(items, { placeHolder: "Tables" });
          if (!pick) return;
          const [schema, name] = pick.label.split(".");
          const cq = `select c.ordinal_position, c.column_name, c.data_type, c.is_nullable, c.column_default, c.character_maximum_length, c.numeric_precision, c.numeric_scale, case when tc.constraint_type = 'PRIMARY KEY' then true else false end as is_pk from information_schema.columns c left join information_schema.key_column_usage kcu on kcu.table_schema = c.table_schema and kcu.table_name = c.table_name and kcu.column_name = c.column_name left join information_schema.table_constraints tc on tc.constraint_schema = kcu.constraint_schema and tc.constraint_name = kcu.constraint_name and tc.table_schema = kcu.table_schema and tc.table_name = kcu.table_name and tc.constraint_type = 'PRIMARY KEY' where c.table_schema = $1 and c.table_name = $2 order by c.ordinal_position`;
          const cr = await client.query(cq, [schema, name]);
          output.appendLine("");
          output.appendLine(`Columns of ${schema}.${name}`);
          cr.rows.forEach(x => {
            const parts = [];
            parts.push(`${x.ordinal_position}. ${x.column_name}`);
            parts.push(`${x.data_type}${typeSuffix(x)}`);
            if (x.is_pk) parts.push("PK");
            parts.push(x.is_nullable === "NO" ? "NOT NULL" : "NULLABLE");
            if (x.column_default) parts.push(`default=${x.column_default}`);
            output.appendLine(parts.join("  "));
          });
          const colItems = cr.rows.map(x => ({ label: x.column_name, description: `${x.data_type}${typeSuffix(x)}  ${x.is_pk ? "PK  " : ""}${x.is_nullable === "NO" ? "NOT NULL" : "NULLABLE"}`.trim() }));
          await vscode.window.showQuickPick(colItems, { placeHolder: `Columns of ${schema}.${name}` });
        } finally {
          try { await client.end(); } catch {}
        }
      } else if (kind === "mysql") {
        const conn = await mysql.createConnection(dbUrl);
        try {
          let dbName = "";
          try { const u = new URL(dbUrl); dbName = (u.pathname || "").replace(/^\//, ""); } catch {}
          if (!dbName) {
            dbName = await vscode.window.showInputBox({ prompt: "Enter MySQL database name", ignoreFocusOut: true, validateInput: (v) => (v && v.trim().length > 0 ? null : "Required") });
            if (!dbName) return;
          }
          const [rows] = await conn.execute(`select table_name as name, coalesce(table_rows,0) as rows_estimate, coalesce(data_length,0)+coalesce(index_length,0) as total_bytes from information_schema.tables where table_type='BASE TABLE' and table_schema = ? order by table_name`, [dbName]);
          output.appendLine(`Tables of ${dbName}`);
          rows.forEach((x) => {
            output.appendLine(`${x.name}  rows≈${x.rows_estimate}  size=${humanBytes(Number(x.total_bytes))}`);
          });
          const items = rows.map((x) => ({ label: `${x.name}`, description: `rows≈${x.rows_estimate}  size=${humanBytes(Number(x.total_bytes))}` }));
          const pick = await vscode.window.showQuickPick(items, { placeHolder: "Tables" });
          if (!pick) return;
          const name = pick.label;
          const [cols] = await conn.execute(`select 
            ordinal_position as ordinal_position,
            column_name as column_name,
            data_type as data_type,
            is_nullable as is_nullable,
            column_default as column_default,
            character_maximum_length as character_maximum_length,
            numeric_precision as numeric_precision,
            numeric_scale as numeric_scale,
            case when column_key='PRI' then true else false end as is_pk
          from information_schema.columns 
          where table_schema = ? and table_name = ? 
          order by ordinal_position`, [dbName, name]);
          output.appendLine("");
          output.appendLine(`Columns of ${dbName}.${name}`);
          const normalized = cols.map(x => ({
            ordinal_position: x.ordinal_position ?? x.ORDINAL_POSITION,
            column_name: x.column_name ?? x.COLUMN_NAME,
            data_type: x.data_type ?? x.DATA_TYPE,
            is_nullable: x.is_nullable ?? x.IS_NULLABLE,
            column_default: x.column_default ?? x.COLUMN_DEFAULT,
            character_maximum_length: x.character_maximum_length ?? x.CHARACTER_MAXIMUM_LENGTH,
            numeric_precision: x.numeric_precision ?? x.NUMERIC_PRECISION,
            numeric_scale: x.numeric_scale ?? x.NUMERIC_SCALE,
            is_pk: x.is_pk ?? x.IS_PK
          }));
          normalized.forEach(x => {
            const parts = [];
            parts.push(`${x.ordinal_position}. ${x.column_name}`);
            parts.push(`${x.data_type}${typeSuffix(x)}`);
            if (x.is_pk) parts.push("PK");
            parts.push(x.is_nullable === "NO" ? "NOT NULL" : "NULLABLE");
            if (x.column_default != null) parts.push(`default=${x.column_default}`);
            output.appendLine(parts.join("  "));
          });
          const colItems = normalized.map(x => ({ label: x.column_name, description: `${x.data_type}${typeSuffix(x)}  ${x.is_pk ? "PK  " : ""}${x.is_nullable === "NO" ? "NOT NULL" : "NULLABLE"}`.trim() }));
          await vscode.window.showQuickPick(colItems, { placeHolder: `Columns of ${dbName}.${name}` });
        } finally {
          try { await conn.end(); } catch {}
        }
      } else if (kind === "mongodb") {
        let dbName = "";
        try { const u = new URL(dbUrl); dbName = (u.pathname || "").replace(/^\//, ""); } catch {}
        if (!dbName) {
          dbName = await vscode.window.showInputBox({ prompt: "Enter MongoDB database name", ignoreFocusOut: true, validateInput: (v) => (v && v.trim().length > 0 ? null : "Required") });
          if (!dbName) return;
        }
        const client = new MongoClient(dbUrl);
        try {
          await client.connect();
          const db = client.db(dbName);
          const cols = await db.listCollections({}, { nameOnly: true }).toArray();
          output.appendLine("Collections");
          cols.forEach(c => output.appendLine(`${dbName}.${c.name}`));
          const items = cols.map(c => ({ label: c.name }));
          const pick = await vscode.window.showQuickPick(items, { placeHolder: "Collections" });
          if (!pick) return;
          const name = pick.label;
          const sample = await db.collection(name).find({}).limit(100).toArray();
          const fields = collectMongoFieldTypes(sample);
          output.appendLine("");
          output.appendLine(`Fields of ${dbName}.${name}`);
          fields.sort((a,b)=>a.field.localeCompare(b.field)).forEach((f, i) => {
            output.appendLine(`${i + 1}. ${f.field}  ${f.types}`);
          });
          const fieldItems = fields.map(f => ({ label: f.field, description: f.types }));
          await vscode.window.showQuickPick(fieldItems, { placeHolder: `Fields of ${dbName}.${name}` });
        } finally {
          try { await client.close(); } catch {}
        }
      } else {
        vscode.window.showErrorMessage("Unsupported database URL");
      }
    } catch (e) {
      vscode.window.showErrorMessage(String(e.message || e));
    }
  });
};

