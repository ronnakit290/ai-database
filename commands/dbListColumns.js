const vscode = require("vscode");
const { Client } = require("pg");

function typeSuffix(x) {
  if (x.character_maximum_length != null) return `(${x.character_maximum_length})`;
  if (x.numeric_precision != null) return `(${x.numeric_precision}${x.numeric_scale != null ? "," + x.numeric_scale : ""})`;
  return "";
}

module.exports = function (context) {
  return vscode.commands.registerCommand("ai-database.dbListColumns", async function () {
    const dbUrl = await context.secrets.get("ai-database.dbUrl");
    if (!dbUrl) {
      vscode.window.showWarningMessage("Database URL not set. Run 'DB Set Database URL'.");
      return;
    }
    const client = new Client({ connectionString: dbUrl });
    const output = vscode.window.createOutputChannel("AI Database");
    try {
      await client.connect();
      const t = await client.query(`select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema') order by n.nspname, c.relname`);
      if (!t.rows.length) {
        vscode.window.showInformationMessage("No tables found.");
        return;
      }
      const pick = await vscode.window.showQuickPick(t.rows.map(x => ({ label: `${x.schema}.${x.name}` })), { placeHolder: "Select table" });
      if (!pick) return;
      const [schema, name] = pick.label.split(".");
      const q = `select c.ordinal_position, c.column_name, c.data_type, c.is_nullable, c.column_default, c.character_maximum_length, c.numeric_precision, c.numeric_scale, case when tc.constraint_type = 'PRIMARY KEY' then true else false end as is_pk from information_schema.columns c left join information_schema.key_column_usage kcu on kcu.table_schema = c.table_schema and kcu.table_name = c.table_name and kcu.column_name = c.column_name left join information_schema.table_constraints tc on tc.constraint_schema = kcu.constraint_schema and tc.constraint_name = kcu.constraint_name and tc.table_schema = kcu.table_schema and tc.table_name = kcu.table_name and tc.constraint_type = 'PRIMARY KEY' where c.table_schema = $1 and c.table_name = $2 order by c.ordinal_position`;
      const r = await client.query(q, [schema, name]);
      output.show(true);
      output.appendLine(`Columns of ${schema}.${name}`);
      r.rows.forEach(x => {
        const parts = [];
        parts.push(`${x.ordinal_position}. ${x.column_name}`);
        parts.push(`${x.data_type}${typeSuffix(x)}`);
        if (x.is_pk) parts.push("PK");
        parts.push(x.is_nullable === "NO" ? "NOT NULL" : "NULLABLE");
        if (x.column_default) parts.push(`default=${x.column_default}`);
        output.appendLine(parts.join("  "));
      });
    } catch (e) {
      vscode.window.showErrorMessage(String(e.message || e));
    } finally {
      try { await client.end(); } catch {}
    }
  });
};
