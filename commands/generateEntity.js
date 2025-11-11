const vscode = require("vscode");
const OpenAI = require("openai");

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
      const dbName = await vscode.window.showInputBox({
        prompt: "Database name",
        ignoreFocusOut: true,
        validateInput: (v) => (v && v.trim().length > 0 ? null : "Required"),
      });
      if (!dbName) {
        return;
      }
      const brief = await vscode.window.showInputBox({
        prompt: "Brief info",
        placeHolder: "e.g. user accounts with roles and profile",
        ignoreFocusOut: true,
      });
      let cancelled = false;
      let success = false;
      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Generating ${dbName} entity`,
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
          try {
            const resp = await client.chat.completions.create({
              model,
              messages: [
                { role: "system", content: "You output only JSON. No markdown, no code fences, no explanations." },
                { role: "user", content: `Create a JSON array of table definitions for database \"${dbName}\". Format strictly as JSON: [{\"table\":\"table_name\",\"columns\":[{\"name\":\"id\",\"type\":\"uuid\",\"length\":1...2...3...,\"null\":false,\"primary\":true,\"unique\":false,\"default\":null}]}]. Column keys: name(string), type(string), length(optional), null(boolean), primary(optional boolean), unique(optional boolean), default(optional). Use generic types: string,int,float,boolean,date,datetime,text,uuid,json. ${brief ? `Additional info: ${brief}` : ""}` }
              ]
            });
            const docUri = vscode.Uri.parse(`untitled:${dbName}.json`);
            const doc = await vscode.workspace.openTextDocument(docUri);
            await vscode.languages.setTextDocumentLanguage(doc, 'json');
            const editor = await vscode.window.showTextDocument(doc, { preview: false });
            const textRaw = (resp && resp.choices && resp.choices[0] && resp.choices[0].message && resp.choices[0].message.content) ? resp.choices[0].message.content : '';
            if (token.isCancellationRequested) { cancelled = true; return; }
            if (textRaw) {
              await editor.edit(b => b.insert(new vscode.Position(0, 0), textRaw));
            }
            const text = String(textRaw || '').trim();
            schema = JSON.parse(text);
            if (!Array.isArray(schema)) {
              throw new Error('Invalid JSON');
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
          const jsonUri = vscode.Uri.joinPath(dir, `${sanitize(dbName)}.json`);
          try {
            await vscode.workspace.fs.writeFile(jsonUri, Buffer.from(JSON.stringify(schema, null, 2), "utf8"));
          } catch (e) {
            const msg = e && e.message ? e.message : String(e);
            vscode.window.showErrorMessage(`Failed to write JSON file: ${msg}`);
            return;
          }
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "Selecting output folder" });
          const active = vscode.window.activeTextEditor ? vscode.window.activeTextEditor.document.uri : root;
          const targetSel = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, defaultUri: active, openLabel: "Select output folder" });
          if (!targetSel || !targetSel.length) {
            return;
          }
          const outDir = targetSel[0];
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "Selecting library" });
          const lib = await vscode.window.showQuickPick(["TypeORM", "Prisma", "Sequelize", "Mongoose"], { placeHolder: "Select database library", ignoreFocusOut: true });
          if (!lib) {
            return;
          }
          const pascal = (s) => s.replace(/[^a-zA-Z0-9]+/g, " ").split(" ").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join("");
          const snake = (s) => s.replace(/[^a-zA-Z0-9]+/g, " ").trim().split(/\s+/).join("_").toLowerCase();
          const singular = (s) => {
            const x = String(s || '').trim();
            const l = x.toLowerCase();
            if (l.endsWith('ies')) return x.slice(0, -3) + 'y';
            if (l.endsWith('ses')) return x.slice(0, -2);
            if (l.endsWith('s') && !l.endsWith('ss')) return x.slice(0, -1);
            return x;
          };
          const mapBase = (t) => {
            const n = String(t || "").toLowerCase();
            if (n === "string" || n === "text") return "string";
            if (n === "int" || n === "integer") return "int";
            if (n === "float" || n === "double" || n === "decimal" || n === "number") return "float";
            if (n === "boolean" || n === "bool") return "boolean";
            if (n === "date") return "date";
            if (n === "datetime" || n === "timestamp") return "datetime";
            if (n === "uuid") return "uuid";
            if (n === "json") return "json";
            return "string";
          };
          const toTypeORM = (entityName, fields) => {
            const imports = new Set(["Entity", "Column"]);
            let body = "";
            for (const f of fields) {
              const name = f.name;
              const base = mapBase(f.type);
              const opts = [];
              if (base === "string") {
                opts.push(`type: 'varchar'`);
                if (f.length) opts.push(`length: ${JSON.stringify(String(f.length))}`);
              } else if (base === "int") {
                opts.push(`type: 'int'`);
              } else if (base === "float") {
                opts.push(`type: 'float'`);
              } else if (base === "boolean") {
                opts.push(`type: 'boolean'`);
              } else if (base === "date") {
                opts.push(`type: 'date'`);
              } else if (base === "datetime") {
                opts.push(`type: 'timestamp'`);
              } else if (base === "text") {
                opts.push(`type: 'text'`);
              } else if (base === "uuid") {
                opts.push(`type: 'uuid'`);
              } else if (base === "json") {
                opts.push(`type: 'json'`);
              }
              if (f.null === true) opts.push("nullable: true");
              if (f.unique === true) opts.push("unique: true");
              if (typeof f.default !== "undefined") opts.push(`default: ${JSON.stringify(f.default)}`);
              if (f.primary === true) {
                imports.add("PrimaryGeneratedColumn");
                body += `  @PrimaryGeneratedColumn()\n  ${name};\n`;
              } else {
                body += `  @Column({ ${opts.join(", ")} })\n  ${name};\n`;
              }
            }
            const imp = `import { ${Array.from(imports).join(", ")} } from "typeorm"`;
            const cls = pascal(entityName);
            const table = snake(singular(entityName));
            const code = `${imp};\n\n@Entity('${table}')\nexport class ${cls} {\n${body}}\n`;
            return { [`${snake(cls)}.entity.ts`]: code };
          };
          const toPrisma = (entityName, fields) => {
            const cls = pascal(entityName);
            let body = `model ${cls} {\n`;
            for (const f of fields) {
              const name = f.name;
              const base = mapBase(f.type);
              let t = "String";
              if (base === "int") t = "Int";
              else if (base === "float") t = "Float";
              else if (base === "boolean") t = "Boolean";
              else if (base === "date" || base === "datetime") t = "DateTime";
              else if (base === "json") t = "Json";
              let line = `  ${name} ${t}`;
              if (f.null === true) line += `?`;
              if (f.primary === true) line += ` @id`;
              if (typeof f.default !== "undefined") line += ` @default(${typeof f.default === "string" ? `"${f.default}"` : String(f.default)})`;
              if (f.unique === true) line += ` @unique`;
              body += line + `\n`;
            }
            body += `}\n`;
            return { [`${snake(cls)}.prisma`]: body };
          };
          const toSequelize = (entityName, fields) => {
            let body = "";
            for (const f of fields) {
              const base = mapBase(f.type);
              let t = "DataTypes.STRING";
              if (base === "int") t = "DataTypes.INTEGER";
              else if (base === "float") t = "DataTypes.FLOAT";
              else if (base === "boolean") t = "DataTypes.BOOLEAN";
              else if (base === "date") t = "DataTypes.DATEONLY";
              else if (base === "datetime") t = "DataTypes.DATE";
              else if (base === "text") t = "DataTypes.TEXT";
              else if (base === "uuid") t = "DataTypes.UUID";
              const opts = [];
              opts.push(`type: ${t}${base === "string" && f.length ? `(${Number.isFinite(f.length) ? f.length : ""})` : ""}`);
              if (f.null === true) opts.push("allowNull: true"); else opts.push("allowNull: false");
              if (f.unique === true) opts.push("unique: true");
              if (typeof f.default !== "undefined") opts.push(`defaultValue: ${JSON.stringify(f.default)}`);
              if (f.primary === true) opts.push("primaryKey: true");
              body += `    ${f.name}: { ${opts.join(", ")} },\n`;
            }
            const cls = pascal(entityName);
            const code = `const { DataTypes, Model } = require('sequelize');\n\nmodule.exports = (sequelize) => {\n  class ${cls} extends Model {}\n  ${cls}.init({\n${body}  }, { sequelize, modelName: '${cls}' });\n  return ${cls};\n};\n`;
            return { [`${snake(cls)}.model.js`]: code };
          };
          const toMongoose = (entityName, fields) => {
            let body = "";
            for (const f of fields) {
              const base = mapBase(f.type);
              let t = "String";
              if (base === "int" || base === "float") t = "Number";
              else if (base === "boolean") t = "Boolean";
              else if (base === "date" || base === "datetime") t = "Date";
              else if (base === "json") t = "Object";
              let opts = [];
              opts.push(`type: ${t}`);
              if (f.null === true) opts.push("required: false"); else opts.push("required: true");
              if (f.unique === true) opts.push("unique: true");
              if (typeof f.default !== "undefined") opts.push(`default: ${JSON.stringify(f.default)}`);
              body += `  ${f.name}: { ${opts.join(", ")} },\n`;
            }
            const cls = pascal(entityName);
            const code = `const mongoose = require('mongoose');\nconst schema = new mongoose.Schema({\n${body}});\nmodule.exports = mongoose.model('${cls}', schema);\n`;
            return { [`${snake(cls)}.model.js`]: code };
          };
          if (token.isCancellationRequested) {
            cancelled = true;
            return;
          }
          progress.report({ message: "Generating files" });
          let files = {};
          for (const tdef of schema) {
            const entity = (tdef && (tdef.table || tdef.name)) ? (tdef.table || tdef.name) : dbName;
            const cols = Array.isArray(tdef && tdef.columns) ? tdef.columns : [];
            if (!cols.length) continue;
            let chunk = {};
            if (lib === "TypeORM") chunk = toTypeORM(entity, cols);
            else if (lib === "Prisma") chunk = toPrisma(entity, cols);
            else if (lib === "Sequelize") chunk = toSequelize(entity, cols);
            else if (lib === "Mongoose") chunk = toMongoose(entity, cols);
            for (const [k,v] of Object.entries(chunk)) { files[k] = v; }
          }
          progress.report({ message: "Writing files" });
          for (const [fname, content] of Object.entries(files)) {
            const uri = vscode.Uri.joinPath(outDir, fname);
            await vscode.workspace.fs.writeFile(uri, Buffer.from(content, "utf8"));
          }
          success = true;
        }
      );
      if (cancelled) return;
      if (success) vscode.window.showInformationMessage("Generation completed.");
    }
  );
};
