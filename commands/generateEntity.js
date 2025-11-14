const vscode = require("vscode");
const OpenAI = require("openai");
const jsonToFile = require("../utils/jsonToFile");

module.exports = function (context) {
  return vscode.commands.registerCommand(
    "ai-database.generateEntity",
    async function () {
      const cfg = vscode.workspace.getConfiguration("ai-database");
      const apiKey = await context.secrets.get("ai-database.apiKey");
      if (!apiKey) {
        const action = await vscode.window.showErrorMessage(
          "AI API Key is required.",
          "Set API Key"
        );
        if (action === "Set API Key") {
          await vscode.commands.executeCommand("ai-database.aiApiKeys");
        }
        return;
      }
      const baseUrl = cfg.get("baseUrl") || "https://api.openai.com/v1";
      const model = cfg.get("model") || "gpt-4o-mini";
      const brief = await vscode.window.showInputBox({
        prompt: "Brief info",
        placeHolder: "e.g. user accounts with roles and profile",
        ignoreFocusOut: true,
      });
      const oldSubPath = cfg.get("outSubPath") || "/src/models";
      const outSubPath = await vscode.window.showInputBox({
        prompt: "Output path",
        placeHolder: "/src/models",
        value: oldSubPath,
        ignoreFocusOut: true,
        validateInput: (v) => (typeof v === 'string' && v.trim() ? null : "Required"),
      });
      if (outSubPath === undefined) return;
      cfg.update("outSubPath", outSubPath);
      const templateName = await vscode.window.showInputBox({
        prompt: "Template file name",
        placeHolder: "{{name}}.entity.js",
        value: "{{name}}.entity.js",
        ignoreFocusOut: true,
        validateInput: (v) => (typeof v === 'string' && v.trim() ? null : "Required"),
      });
      if (templateName === undefined) return;
      let cancelled = false;
      let success = false;
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Generating database schema`,
          cancellable: true,
        },
        async (progress, token) => {
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "Calling AI" });
          const client = new OpenAI({ apiKey, baseURL: baseUrl });
          let schema;
          let aiDbName = '';
          let tables = [];
          try {
            const resp = await client.chat.completions.create({
              model,
              messages: [
                { role: "system", content: "You output only JSON. No markdown, no code fences, no explanations." },
                { role: "user", content: `Generate a MySQL database schema. Output strictly as JSON in the following format: [\"database name\", [ { \"table\": \"table_name\", \"columns\": [ { \"name\": \"id\", \"type\": \"int\", \"null\": false, \"primary\": true, \"generated\": true } ] } ] ]. The first item is an auto-generated concise database name string. The second item is an array of table definitions. Each table object may use keys \"table\" or \"table_name\" or \"name\" for the table name and must include \"columns\" as an array of column definitions. Column keys: name(string), type(string), length(optional; include when type is 'varchar'), null(boolean), primary(optional boolean), unique(optional boolean), default(optional), createDate(optional boolean), updateDate(optional boolean), relation(optional one of 'many-to-one','one-to-many','one-to-one','many-to-many'), references(optional object with keys table(string), column(string)), onDelete(optional one of 'cascade','set null','restrict','no action'), onUpdate(optional one of 'cascade','set null','restrict','no action'), generated(optional boolean for AUTO_INCREMENT). Accept synonyms for references: refTable/refColumn or fk { table, column }.

Use only MySQL-aligned types supported here: varchar, int, float, double, decimal, boolean, date, datetime, text, uuid, json. If 'varchar' has no length, assume 255 and set length. Use singular table names (e.g., user, role). Avoid plural forms.

For foreign keys (many-to-one), add a column like user_id that references users.id and set relation: 'many-to-one' with references { table: 'users', column: 'id' }. Use onDelete/onUpdate values: 'cascade' | 'set null' | 'restrict' | 'no action'.

For each table, include created_at with { type: \"datetime\", createDate: true, null: false } and updated_at with { type: \"datetime\", updateDate: true, null: false }.

${brief ? `Additional info: ${brief}` : ""}` }
              ]
            });
            const textRaw = (resp && resp.choices && resp.choices[0] && resp.choices[0].message && resp.choices[0].message.content) ? resp.choices[0].message.content : '';
            if (token.isCancellationRequested) { cancelled = true; return; }
            const text = String(textRaw || '').trim();
            schema = JSON.parse(text);
            if (!Array.isArray(schema) || schema.length !== 2 || typeof schema[0] !== 'string' || !Array.isArray(schema[1])) {
              throw new Error('Invalid JSON');
            }
            aiDbName = String(schema[0] || '').trim() || 'database';
            tables = Array.isArray(schema[1]) ? schema[1] : [];
            const docUri = vscode.Uri.parse(`untitled:${aiDbName}.json`);
            const doc = await vscode.workspace.openTextDocument(docUri);
            await vscode.languages.setTextDocumentLanguage(doc, 'json');
            const editor = await vscode.window.showTextDocument(doc, { preview: false });
            if (textRaw) {
              await editor.edit(b => b.insert(new vscode.Position(0, 0), textRaw));
            }
            for (const t of tables) {
              const cols = Array.isArray(t && t.columns) ? t.columns : [];
              for (const c of cols) {
                if (String(c && c.name).toLowerCase() === 'updated_date') c.name = 'updated_at';
                if (String(c && c.name).toLowerCase() === 'id') {
                  c.type = 'int';
                  c.primary = true;
                  c.null = false;
                  c.generated = true;
                }
              }
              const hasCreated = cols.some(c => String(c && c.name).toLowerCase() === 'created_at');
              const hasUpdated = cols.some(c => String(c && c.name).toLowerCase() === 'updated_at');
              if (!hasCreated) {
                cols.push({ name: 'created_at', type: 'datetime', createDate: true, null: false });
              }
              if (!hasUpdated) {
                cols.push({ name: 'updated_at', type: 'datetime', updateDate: true, null: false });
              }
              const norm = [];
              for (const c of cols) {
                const x = { ...c };
                const rtab = x.refTable || x.ref_table || (x.references && x.references.table) || (x.fk && x.fk.table);
                const rcol = x.refColumn || x.ref_column || (x.references && x.references.column) || (x.fk && x.fk.column);
                if (!x.references && (rtab || rcol)) x.references = { table: String(rtab || ''), column: String(rcol || '') };
                if (typeof x.relation === 'string') x.relation = x.relation.toLowerCase();
                if (typeof x.onDelete === 'string') x.onDelete = x.onDelete.toLowerCase();
                if (typeof x.onUpdate === 'string') x.onUpdate = x.onUpdate.toLowerCase();
                if (String(x.type || '').toLowerCase() === 'varchar') {
                  if (!x.length) x.length = 255;
                  x.type = 'string';
                }
                delete x.refTable; delete x.ref_table; delete x.refColumn; delete x.ref_column; delete x.fk;
                norm.push(x);
              }
              t.columns = norm;
            }
          } catch (e) {
            const msg = e && e.message ? e.message : String(e);
            vscode.window.showErrorMessage(`Failed to generate JSON schema: ${msg}`);
            return;
          }
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "Writing JSON" });
          const root = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length ? vscode.workspace.workspaceFolders[0].uri : undefined;
          if (!root) {
            vscode.window.showErrorMessage("No workspace open");
            return;
          }
          const sanitize = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "entity";
          const dir = vscode.Uri.joinPath(root, ".ai-database");
          try {
            await vscode.workspace.fs.createDirectory(dir);
          } catch {}
          const jsonUri = vscode.Uri.joinPath(dir, `${sanitize(aiDbName)}.json`);
          try {
            await vscode.workspace.fs.writeFile(jsonUri, Buffer.from(JSON.stringify([aiDbName, tables], null, 2), "utf8"));
          } catch (e) {
            const msg = e && e.message ? e.message : String(e);
            vscode.window.showErrorMessage(`Failed to write JSON file: ${msg}`);
            return;
          }
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "Preparing output folder" });
          const normPath = String(outSubPath || "/src/models").replace(/\\+/g, "/");
          const parts = normPath.replace(/^\//, "").split("/").filter(Boolean);
          const outDir = vscode.Uri.joinPath(root, ...parts);
          try { await vscode.workspace.fs.createDirectory(outDir); } catch {}
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "Generating files" });
          await jsonToFile({
            tables,
            enableTablePick: true,
            outDir,
            templateName
          });
          success = true;
        }
      );
      if (cancelled) return;
      if (success) vscode.window.showInformationMessage("Generation completed.");
    }
  );
};
