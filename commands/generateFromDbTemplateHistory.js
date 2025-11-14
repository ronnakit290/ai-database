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

async function pickMany(items, preselected) {
  const qp = vscode.window.createQuickPick();
  qp.title = "Select tables";
  qp.canSelectMany = true;
  qp.items = items;
  if (preselected && preselected.size) {
    qp.selectedItems = items.filter(i => preselected.has(String(i.table || i.label).toLowerCase()));
  } else {
    qp.selectedItems = items;
  }
  qp.ignoreFocusOut = true;
  const picked = await new Promise(resolve => {
    qp.onDidAccept(() => { resolve(qp.selectedItems); qp.hide(); });
    qp.onDidHide(() => resolve(undefined));
    qp.show();
  });
  return Array.isArray(picked) ? picked : [];
}

async function pickHistoryMany(history) {
  if (!Array.isArray(history) || !history.length) return [];
  const qp = vscode.window.createQuickPick();
  qp.title = "Select template history";
  qp.canSelectMany = true;
  qp.items = history.map((h, idx) => {
    const base = h.templateFile ? path.basename(h.templateFile) : h.template || "template";
    const ts = h.createdAt || "";
    const label = `${base}`;
    const detail = [h.primary ? `primary: ${h.primary}` : "", ts ? `at: ${ts}` : ""].filter(Boolean).join(" | ");
    return { label, detail, idx };
  });
  qp.selectedItems = qp.items;
  qp.ignoreFocusOut = true;
  const picked = await new Promise(resolve => {
    qp.onDidAccept(() => { resolve(qp.selectedItems); qp.hide(); });
    qp.onDidHide(() => resolve(undefined));
    qp.show();
  });
  if (!Array.isArray(picked) || !picked.length) return [];
  return picked.map(p => history[p.idx]).filter(Boolean);
}

function historyBaseDir(fallbackDir) {
  if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length) {
    return vscode.workspace.workspaceFolders[0].uri.fsPath;
  }
  return fallbackDir;
}

async function loadHistoryFile(baseDir) {
  const rootDir = historyBaseDir(baseDir || "");
  if (!rootDir) return { uri: null, data: { version: 1, history: [] } };
  const fileUri = vscode.Uri.file(path.join(rootDir, ".ai-database-template.json"));
  try {
    const data = await vscode.workspace.fs.readFile(fileUri);
    const txt = Buffer.from(data).toString("utf8");
    const parsed = JSON.parse(txt);
    if (parsed && Array.isArray(parsed.history)) return { uri: fileUri, data: parsed };
  } catch {}
  return { uri: fileUri, data: { version: 1, history: [] } };
}

module.exports = function (context) {
  return vscode.commands.registerCommand("ai-database.generateFromDbTemplateHistory", async function () {
    const editor = vscode.window.activeTextEditor;
    let dirPath = "";
    if (editor && editor.document && editor.document.uri.scheme === "file") {
      dirPath = path.dirname(editor.document.uri.fsPath);
    } else if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length) {
      dirPath = vscode.workspace.workspaceFolders[0].uri.fsPath;
    } else {
      vscode.window.showErrorMessage("No folder to read history");
      return;
    }
    const { uri: historyUri, data: histData } = await loadHistoryFile(dirPath);
    if (!historyUri || !histData.history || !histData.history.length) {
      vscode.window.showWarningMessage("No template history found");
      return;
    }
    const chosenList = await pickHistoryMany(histData.history);
    if (!chosenList.length) return;
    const dbUrl = await context.secrets.get("ai-database.dbUrl");
    if (!dbUrl) {
      const action = await vscode.window.showErrorMessage("Database URL not set.", "Set Database URL");
      if (action === "Set Database URL") await vscode.commands.executeCommand("ai-database.setDatabaseUrl");
      return;
    }
    const tables = await listTables(context, dbUrl);
    if (!tables.length) {
      vscode.window.showWarningMessage("No tables found");
      return;
    }
    const allExisting = new Set();
    for (const h of chosenList) {
      const arr = Array.isArray(h.items) ? h.items : [];
      for (const it of arr) {
        const nm = String(it.tableName || "").toLowerCase();
        if (nm) allExisting.add(nm);
      }
    }
    const pickedTables = await pickMany(tables, null);
    if (!pickedTables.length) return;
    let lastOut = null;
    for (const chosen of chosenList) {
      const templateFile = chosen.templateFile;
      if (!templateFile) continue;
      let templateContent = "";
      try {
        const tUri = vscode.Uri.file(templateFile);
        const data = await vscode.workspace.fs.readFile(tUri);
        templateContent = Buffer.from(data).toString("utf8");
      } catch {
        continue;
      }
      const primary = chosen.primary || "";
      if (!primary) continue;
      const templ = chosen.template || "{{name}}.txt";
      const fileStyle = chosen.fileStyle || "snake";
      const outDir = chosen.dirPath || dirPath;
      const re = new RegExp(primary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      const historyItems = Array.isArray(chosen.items) ? [...chosen.items] : [];
      for (const it of pickedTables) {
        const tableName = it.table || it.label;
        if (!tableName) continue;
        const replaced = templateContent.replace(re, (mm) => convertByStyle(tableName, detectCaseStyle(mm)));
        const nm = convertByStyle(tableName, fileStyle);
        const forms = {
          name: nm,
          name_title: toPascal(tableName),
          name_lower: toLower(tableName),
          name_upper: toUpper(tableName),
          name_camel: toCamel(tableName),
        };
        let outName = templ.replace(/\{\{\s*name(?:_(title|lower|upper|camel))?\s*\}\}/g, (__ , g1) => (g1 ? forms[`name_${g1}`] : forms.name));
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
        const outUri = vscode.Uri.file(path.join(outDir, outName));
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
      for (let i = 0; i < histData.history.length; i++) {
        const h = histData.history[i];
        if (h && h.createdAt === chosen.createdAt && h.template === chosen.template && h.primary === chosen.primary) {
          histData.history[i] = { ...h, items: historyItems };
          break;
        }
      }
    }
    if (!lastOut) return;
    const outJson = JSON.stringify(histData, null, 2);
    await vscode.workspace.fs.writeFile(historyUri, Buffer.from(outJson, "utf8"));
    await vscode.window.showTextDocument(lastOut, { preview: false });
    vscode.window.showInformationMessage(`Generated from ${chosenList.length} history item(s)`);
  });
};
